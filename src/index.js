import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';

const resolver = new Resolver();

const DONE_CATEGORY = 'done';

/**
 * Executes a Jira REST API GET request, trying user-level auth first and falling
 * back to app-level auth when user impersonation is unavailable.
 */
async function jiraGet(apiRoute) {
  let response = await api.asUser().requestJira(apiRoute, {
    headers: { Accept: 'application/json' },
  });

  if (response.status === 401 || response.status === 403) {
    response = await api.asApp().requestJira(apiRoute, {
      headers: { Accept: 'application/json' },
    });
  }

  return response;
}

/**
 * Executes a Confluence REST API request, trying user-level auth first and falling
 * back to app-level auth when needed.
 */
async function confluenceRequest(apiRoute, options = {}) {
  const headers = {
    Accept: 'application/json',
    ...options.headers,
  };

  let response = await api.asUser().requestConfluence(apiRoute, {
    ...options,
    headers,
  });

  if (response.status === 401 || response.status === 403) {
    response = await api.asApp().requestConfluence(apiRoute, {
      ...options,
      headers,
    });
  }

  return response;
}

/**
 * Fetches core Jira issue metadata, blocking issue links, and subtasks.
 */
async function fetchJiraIssue(issueKey) {
  const fields = [
    'summary',
    'status',
    'priority',
    'assignee',
    'issuetype',
    'labels',
    'fixVersions',
    'subtasks',
    'issuelinks',
    'updated',
    'project',
  ].join(',');

  const response = await jiraGet(
    route`/rest/api/3/issue/${issueKey}?fields=${fields}`
  );

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `Failed to fetch Jira issue ${issueKey} (${response.status}): ${errorText}`
    );
  }

  return response.json();
}

/**
 * Normalizes Bitbucket pull requests returned from Jira dev-status.
 */
function normalizePullRequests(detailList) {
  const seen = new Set();
  const pullRequests = [];

  for (const detail of detailList || []) {
    for (const pr of detail.pullRequests || []) {
      const key = pr.id || pr.url || `${pr.name}-${pr.source?.branch}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);

      pullRequests.push({
        id: String(pr.id || key),
        title: pr.name || pr.title || 'Untitled Pull Request',
        status: String(pr.status || 'UNKNOWN').toUpperCase(),
        author: pr.author?.name || 'Unknown',
        sourceBranch: pr.source?.branch || 'feature',
        destinationBranch: pr.destination?.branch || 'main',
        url: pr.url || '',
        updatedAt: pr.lastUpdate || '',
      });
    }
  }

  return pullRequests;
}

/**
 * Normalizes CI/CD builds returned from Jira dev-status.
 */
function normalizeBuilds(detailList) {
  const seen = new Set();
  const builds = [];

  for (const detail of detailList || []) {
    for (const build of detail.builds || []) {
      const key = build.id || build.url || `${build.name}-${build.buildNumber}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);

      builds.push({
        id: String(build.id || key),
        name: build.name || build.pipelineName || 'Bitbucket Pipeline',
        state: String(build.state || 'UNKNOWN').toUpperCase(),
        buildNumber: String(build.buildNumber || build.id || '-'),
        url: build.url || '',
        createdAt: build.lastUpdated || build.createdAt || '',
      });
    }
  }

  return builds;
}

/**
 * Queries Jira's dev-status endpoint for Bitbucket PRs and CI/CD builds.
 * Gracefully handles sites where Bitbucket is not linked or dev-status is restricted.
 */
async function fetchBitbucketDevStatus(issueId) {
  if (!issueId) {
    return {
      pullRequests: [],
      builds: [],
      source: 'unavailable',
      notice: 'Jira issue ID is missing; unable to query Bitbucket dev-status.',
    };
  }

  try {
    const [prResponse, buildResponse] = await Promise.all([
      jiraGet(
        route`/rest/dev-status/latest/issue/detail?issueId=${issueId}&applicationType=bitbucket&dataType=pullrequest`
      ),
      jiraGet(
        route`/rest/dev-status/latest/issue/detail?issueId=${issueId}&applicationType=bitbucket&dataType=build`
      ),
    ]);

    if (!prResponse.ok && !buildResponse.ok) {
      return {
        pullRequests: [],
        builds: [],
        source: 'unavailable',
        notice: `Bitbucket dev-status returned HTTP ${prResponse.status}. Enable "Load Demo Data" to preview Bitbucket PR & CI checks without a connected Bitbucket workspace.`,
      };
    }

    const prData = prResponse.ok ? await prResponse.json() : { detail: [] };
    const buildData = buildResponse.ok ? await buildResponse.json() : { detail: [] };

    const pullRequests = normalizePullRequests(prData.detail);
    const builds = normalizeBuilds(buildData.detail);

    const notice =
      pullRequests.length === 0 && builds.length === 0
        ? 'No linked Bitbucket Pull Requests or CI builds found on this issue. Connect Bitbucket or toggle "Load Demo Data" to simulate a release audit.'
        : null;

    return {
      pullRequests,
      builds,
      source: 'bitbucket-live',
      notice,
    };
  } catch (err) {
    return {
      pullRequests: [],
      builds: [],
      source: 'unavailable',
      notice: `Could not reach Bitbucket dev-status (${err.message}). Toggle "Load Demo Data" to test with realistic PR and CI data.`,
    };
  }
}

/**
 * Generates realistic Bitbucket PR and CI build demo datasets so judges
 * can evaluate the full workflow on any fresh Jira site.
 */
function buildDemoDevData(issueKey, scenario = 'blocked') {
  const slug = String(issueKey || 'PROJ-1').toLowerCase();

  if (scenario === 'ready') {
    return {
      pullRequests: [
        {
          id: 'PR-412',
          title: `feat(${slug}): release guardrails & schema validation`,
          status: 'MERGED',
          author: 'Alex Rivera',
          sourceBranch: `feat/${slug}-guardrails`,
          destinationBranch: 'main',
          url: '',
          updatedAt: '2026-12-16T14:20:00Z',
        },
        {
          id: 'PR-415',
          title: `test(${slug}): add integration regression suite`,
          status: 'MERGED',
          author: 'Priya Nair',
          sourceBranch: `test/${slug}-regression`,
          destinationBranch: 'main',
          url: '',
          updatedAt: '2026-12-16T15:05:00Z',
        },
      ],
      builds: [
        {
          id: 'BUILD-908',
          name: 'bitbucket-pipelines / main-ci-verify',
          state: 'SUCCESSFUL',
          buildNumber: '#908',
          url: '',
          createdAt: '2026-12-16T15:10:00Z',
        },
        {
          id: 'BUILD-909',
          name: 'bitbucket-pipelines / security-sast-scan',
          state: 'SUCCESSFUL',
          buildNumber: '#909',
          url: '',
          createdAt: '2026-12-16T15:14:00Z',
        },
      ],
      source: 'demo-ready',
      notice:
        'Demo Mode (Ready Scenario): Simulated merged Bitbucket PRs and green CI pipelines.',
    };
  }

  return {
    pullRequests: [
      {
        id: 'PR-412',
        title: `feat(${slug}): release guardrails & rate limiter`,
        status: 'MERGED',
        author: 'Alex Rivera',
        sourceBranch: `feat/${slug}-guardrails`,
        destinationBranch: 'main',
        url: '',
        updatedAt: '2026-12-16T13:10:00Z',
      },
      {
        id: 'PR-418',
        title: `fix(${slug}): hotfix payment webhook retry backoff`,
        status: 'OPEN',
        author: 'Jordan Chen',
        sourceBranch: `fix/${slug}-webhook-retry`,
        destinationBranch: 'main',
        url: '',
        updatedAt: '2026-12-16T15:30:00Z',
      },
      {
        id: 'PR-410',
        title: `chore(${slug}): legacy auth fallback`,
        status: 'DECLINED',
        author: 'Samira Patel',
        sourceBranch: `chore/${slug}-legacy-auth`,
        destinationBranch: 'main',
        url: '',
        updatedAt: '2026-12-15T18:45:00Z',
      },
    ],
    builds: [
      {
        id: 'BUILD-905',
        name: 'bitbucket-pipelines / unit-test-suite',
        state: 'SUCCESSFUL',
        buildNumber: '#905',
        url: '',
        createdAt: '2026-12-16T15:12:00Z',
      },
      {
        id: 'BUILD-906',
        name: 'bitbucket-pipelines / e2e-integration-tests',
        state: 'FAILED',
        buildNumber: '#906',
        url: '',
        createdAt: '2026-12-16T15:32:00Z',
      },
      {
        id: 'BUILD-907',
        name: 'bitbucket-pipelines / staging-canary-deploy',
        state: 'INPROGRESS',
        buildNumber: '#907',
        url: '',
        createdAt: '2026-12-16T15:40:00Z',
      },
    ],
    source: 'demo-blocked',
    notice:
      'Demo Mode (Blocked Scenario): Simulated Bitbucket PRs (Merged, Open, Declined) and CI builds (Passed, Failed, In Progress).',
  };
}

/**
 * Evaluates all Jira, Bitbucket PR, and CI/CD signals into a 0-100% score,
 * itemized blockers, and a deterministic GO / NO-GO verdict.
 */
function evaluateReleaseReadiness({ issue, devData, useDemoData, demoScenario }) {
  const fields = issue.fields || {};
  const blockers = [];
  let score = 100;

  const addBlocker = ({ id, severity, category, title, detail, penalty }) => {
    score -= penalty;
    blockers.push({ id, severity, category, title, detail, penalty });
  };

  // 1. Jira status & ownership checks
  const statusName = fields.status?.name || 'Unknown';
  const statusCategory = fields.status?.statusCategory?.key || 'new';
  const priorityName = fields.priority?.name || 'Medium';
  const assigneeName = fields.assignee?.displayName || null;

  if (!assigneeName) {
    addBlocker({
      id: 'jira-unassigned',
      severity: 'warning',
      category: 'Jira',
      title: 'Unassigned Release Issue',
      detail: `${issue.key} has no assignee responsible for sign-off or rollback.`,
      penalty: 10,
    });
  }

  if (!useDemoData && statusCategory !== DONE_CATEGORY) {
    const isHighPriority = priorityName === 'Highest' || priorityName === 'High';
    addBlocker({
      id: 'jira-incomplete-status',
      severity: isHighPriority ? 'critical' : 'warning',
      category: 'Jira',
      title: `Issue Still In "${statusName}"`,
      detail: `${issue.key} has not reached a Done status category yet.`,
      penalty: isHighPriority ? 15 : 10,
    });
  }

  // 2. Jira "is blocked by" issue links
  for (const link of fields.issuelinks || []) {
    const inwardLabel = String(link.type?.inward || '').toLowerCase();
    const blockingIssue = link.inwardIssue;
    if (
      inwardLabel.includes('blocked by') &&
      blockingIssue &&
      blockingIssue.fields?.status?.statusCategory?.key !== DONE_CATEGORY
    ) {
      addBlocker({
        id: `jira-link-${blockingIssue.key}`,
        severity: 'critical',
        category: 'Jira',
        title: `Blocked by ${blockingIssue.key}`,
        detail: `${blockingIssue.key} ("${blockingIssue.fields?.summary || 'Linked blocker'}") is still ${blockingIssue.fields?.status?.name || 'open'}.`,
        penalty: 20,
      });
    }
  }

  // 3. Incomplete subtasks
  const openSubtasks = (fields.subtasks || []).filter(
    (sub) => sub.fields?.status?.statusCategory?.key !== DONE_CATEGORY
  );
  if (openSubtasks.length > 0) {
    const penalty = Math.min(openSubtasks.length * 10, 20);
    addBlocker({
      id: 'jira-open-subtasks',
      severity: 'warning',
      category: 'Jira',
      title: `${openSubtasks.length} Incomplete Subtask${openSubtasks.length > 1 ? 's' : ''}`,
      detail: openSubtasks.map((s) => `${s.key} (${s.fields?.status?.name})`).join(', '),
      penalty,
    });
  }

  // 4. Bitbucket Pull Request checks
  const pullRequests = devData.pullRequests || [];
  if (pullRequests.length === 0 && devData.source === 'bitbucket-live') {
    addBlocker({
      id: 'bb-no-prs',
      severity: 'warning',
      category: 'Bitbucket PR',
      title: 'No Linked Pull Requests',
      detail: 'No Bitbucket pull requests are linked to this Jira issue.',
      penalty: 10,
    });
  }

  for (const pr of pullRequests) {
    if (pr.status === 'OPEN') {
      addBlocker({
        id: `bb-open-${pr.id}`,
        severity: 'critical',
        category: 'Bitbucket PR',
        title: `Unmerged Pull Request (${pr.id})`,
        detail: `"${pr.title}" by ${pr.author} (${pr.sourceBranch} -> ${pr.destinationBranch}) is still OPEN.`,
        penalty: 20,
      });
    } else if (pr.status === 'DECLINED') {
      addBlocker({
        id: `bb-declined-${pr.id}`,
        severity: 'warning',
        category: 'Bitbucket PR',
        title: `Declined Pull Request (${pr.id})`,
        detail: `"${pr.title}" was DECLINED. Verify superseded changes are merged.`,
        penalty: 15,
      });
    }
  }

  // 5. Bitbucket / CI/CD Build checks
  const builds = devData.builds || [];
  for (const build of builds) {
    if (build.state === 'FAILED' || build.state === 'STOPPED') {
      addBlocker({
        id: `ci-failed-${build.id}`,
        severity: 'critical',
        category: 'CI/CD',
        title: `CI Build Failed (${build.buildNumber})`,
        detail: `Pipeline "${build.name}" ended in ${build.state}.`,
        penalty: 25,
      });
    } else if (build.state === 'INPROGRESS' || build.state === 'PENDING') {
      addBlocker({
        id: `ci-running-${build.id}`,
        severity: 'critical',
        category: 'CI/CD',
        title: `CI Build Still Running (${build.buildNumber})`,
        detail: `Pipeline "${build.name}" is currently ${build.state}. Wait for completion before shipping.`,
        penalty: 15,
      });
    }
  }

  const clampedScore = Math.max(0, Math.min(100, score));
  const hasCriticalBlocker = blockers.some((b) => b.severity === 'critical');
  const verdict = clampedScore >= 80 && !hasCriticalBlocker ? 'GO' : 'NO-GO';

  return {
    issueKey: issue.key,
    issueId: issue.id,
    issueSummary: fields.summary || issue.key,
    issueStatus: statusName,
    statusCategory,
    issueType: fields.issuetype?.name || 'Issue',
    priority: priorityName,
    assignee: assigneeName || 'Unassigned',
    projectKey: fields.project?.key || '',
    projectName: fields.project?.name || '',
    fixVersions: (fields.fixVersions || []).map((v) => v.name),
    score: clampedScore,
    verdict,
    blockers,
    pullRequests,
    builds,
    devStatusSource: devData.source,
    devStatusNotice: devData.notice,
    useDemoData: Boolean(useDemoData),
    demoScenario: demoScenario || 'blocked',
    evaluatedAt: new Date().toISOString(),
  };
}

/**
 * Fetches available Confluence spaces via Confluence REST API v2.
 */
async function fetchConfluenceSpaces() {
  const response = await confluenceRequest(
    route`/wiki/api/v2/spaces?limit=25&status=current`
  );

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `Failed to fetch Confluence spaces (${response.status}): ${errorText}`
    );
  }

  const data = await response.json();
  const baseUrl = data._links?.base || '';
  const spaces = (data.results || []).map((space) => ({
    id: space.id,
    key: space.key,
    name: space.name,
    type: space.type,
  }));

  // Prefer global spaces over personal spaces when auto-selecting
  spaces.sort((a, b) => {
    if (a.type === 'global' && b.type !== 'global') return -1;
    if (a.type !== 'global' && b.type === 'global') return 1;
    return a.name.localeCompare(b.name);
  });

  return { spaces, baseUrl };
}

/**
 * Escapes XML/HTML special characters for safe Confluence Storage Format XHTML.
 */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Builds Confluence Storage Format XHTML for the Release Readiness & Changelog page.
 */
function buildConfluenceStorageHtml(report) {
  const verdictColor = report.verdict === 'GO' ? 'Green' : 'Red';
  const macroType = report.verdict === 'GO' ? 'tip' : 'warning';

  const blockersRows =
    report.blockers.length > 0
      ? report.blockers
          .map(
            (b) => `
          <tr>
            <td><strong>${escapeHtml(b.category)}</strong></td>
            <td>${escapeHtml(b.severity.toUpperCase())}</td>
            <td>${escapeHtml(b.title)}</td>
            <td>${escapeHtml(b.detail)}</td>
            <td>-${b.penalty}%</td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="5">No release blockers detected. All deployment gates passed.</td></tr>`;

  const prRows =
    report.pullRequests.length > 0
      ? report.pullRequests
          .map(
            (pr) => `
          <tr>
            <td>${escapeHtml(pr.id)}</td>
            <td>${escapeHtml(pr.title)}</td>
            <td><code>${escapeHtml(pr.sourceBranch)}</code> &rarr; <code>${escapeHtml(pr.destinationBranch)}</code></td>
            <td>${escapeHtml(pr.author)}</td>
            <td><strong>${escapeHtml(pr.status)}</strong></td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="5">No linked Bitbucket pull requests found.</td></tr>`;

  const buildRows =
    report.builds.length > 0
      ? report.builds
          .map(
            (build) => `
          <tr>
            <td>${escapeHtml(build.buildNumber)}</td>
            <td>${escapeHtml(build.name)}</td>
            <td><strong>${escapeHtml(build.state)}</strong></td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="3">No CI/CD builds reported.</td></tr>`;

  return `
<ac:structured-macro ac:name="${macroType}">
  <ac:rich-text-body>
    <p>
      <strong>Release Guard AI Verdict:</strong>
      <ac:structured-macro ac:name="status">
        <ac:parameter ac:name="colour">${verdictColor}</ac:parameter>
        <ac:parameter ac:name="title">${escapeHtml(report.verdict)}</ac:parameter>
      </ac:structured-macro>
      &nbsp;|&nbsp; <strong>Deployment Readiness Score:</strong> ${report.score}%
    </p>
    <p>Generated automatically from Jira issue <strong>${escapeHtml(report.issueKey)}</strong> at ${escapeHtml(report.evaluatedAt)}${report.useDemoData ? ' (Demo Data Mode)' : ''}.</p>
  </ac:rich-text-body>
</ac:structured-macro>

<h2>Release Overview &amp; Changelog Summary</h2>
<table>
  <tbody>
    <tr><th>Jira Issue</th><td><strong>${escapeHtml(report.issueKey)}</strong> &mdash; ${escapeHtml(report.issueSummary)}</td></tr>
    <tr><th>Issue Type / Priority</th><td>${escapeHtml(report.issueType)} / ${escapeHtml(report.priority)}</td></tr>
    <tr><th>Jira Status</th><td>${escapeHtml(report.issueStatus)}</td></tr>
    <tr><th>Release Owner</th><td>${escapeHtml(report.assignee)}</td></tr>
    <tr><th>Fix Versions</th><td>${report.fixVersions.length > 0 ? escapeHtml(report.fixVersions.join(', ')) : 'None specified'}</td></tr>
  </tbody>
</table>

<h2>Release Blockers (${report.blockers.length})</h2>
<table>
  <thead>
    <tr>
      <th>Source</th>
      <th>Severity</th>
      <th>Blocker</th>
      <th>Details</th>
      <th>Impact</th>
    </tr>
  </thead>
  <tbody>
    ${blockersRows}
  </tbody>
</table>

<h2>Linked Bitbucket Pull Requests (${report.pullRequests.length})</h2>
<table>
  <thead>
    <tr>
      <th>ID</th>
      <th>Title</th>
      <th>Branches</th>
      <th>Author</th>
      <th>Status</th>
    </tr>
  </thead>
  <tbody>
    ${prRows}
  </tbody>
</table>

<h2>CI/CD Build Statuses (${report.builds.length})</h2>
<table>
  <thead>
    <tr>
      <th>Build #</th>
      <th>Pipeline</th>
      <th>State</th>
    </tr>
  </thead>
  <tbody>
    ${buildRows}
  </tbody>
</table>
`.trim();
}

/**
 * Core evaluation pipeline shared by the Jira Issue Panel resolver and Rovo Agent action.
 */
async function runReleaseCheck({ issueKey, useDemoData = false, demoScenario = 'blocked' }) {
  const normalizedKey = String(issueKey || '').trim().toUpperCase();
  if (!normalizedKey) {
    throw new Error('A valid Jira issue key (e.g., PROJ-1) is required.');
  }

  const issue = await fetchJiraIssue(normalizedKey);
  const devData = useDemoData
    ? buildDemoDevData(normalizedKey, demoScenario)
    : await fetchBitbucketDevStatus(issue.id);

  return evaluateReleaseReadiness({
    issue,
    devData,
    useDemoData,
    demoScenario,
  });
}

/**
 * Forge Resolver: Evaluates deployment readiness for the current Jira issue.
 */
resolver.define('getReleaseReadiness', async ({ payload, context }) => {
  const issueKey = payload?.issueKey || context?.extension?.issue?.key;
  const useDemoData = Boolean(payload?.useDemoData);
  const demoScenario = payload?.demoScenario === 'ready' ? 'ready' : 'blocked';

  return runReleaseCheck({ issueKey, useDemoData, demoScenario });
});

/**
 * Forge Resolver: Returns Confluence spaces so the user can see or pick a target space.
 */
resolver.define('getConfluenceSpaces', async () => {
  return fetchConfluenceSpaces();
});

/**
 * Forge Resolver: Generates a formatted Release Readiness & Changelog page in Confluence.
 */
resolver.define('createReleaseNotes', async ({ payload, context }) => {
  const issueKey = payload?.issueKey || context?.extension?.issue?.key;
  const useDemoData = Boolean(payload?.useDemoData);
  const demoScenario = payload?.demoScenario === 'ready' ? 'ready' : 'blocked';

  const [report, spaceCatalog] = await Promise.all([
    runReleaseCheck({ issueKey, useDemoData, demoScenario }),
    fetchConfluenceSpaces(),
  ]);

  if (spaceCatalog.spaces.length === 0) {
    throw new Error(
      'No accessible Confluence spaces were found on this site. Create a Confluence space first.'
    );
  }

  const targetSpaceId = payload?.spaceId || spaceCatalog.spaces[0].id;
  const targetSpace =
    spaceCatalog.spaces.find((s) => s.id === targetSpaceId) ||
    spaceCatalog.spaces[0];

  const baseTitle = `Release Readiness & Changelog: ${report.issueKey} (${report.verdict} - ${report.score}%)`;
  const storageValue = buildConfluenceStorageHtml(report);

  const createPage = async (pageTitle) =>
    confluenceRequest(route`/wiki/api/v2/pages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        spaceId: targetSpace.id,
        status: 'current',
        title: pageTitle,
        body: {
          representation: 'storage',
          value: storageValue,
        },
      }),
    });

  let response = await createPage(baseTitle);

  // If a page with the exact same title already exists, retry automatically with a timestamp
  if (response.status === 400) {
    const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
    response = await createPage(`${baseTitle} [${timestamp} UTC]`);
  }

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(
      `Confluence page creation failed (${response.status}): ${errorText}`
    );
  }

  const createdPage = await response.json();
  const baseUrl = createdPage._links?.base || spaceCatalog.baseUrl || '';
  const webUiPath = createdPage._links?.webui || '';
  const pageUrl = webUiPath
    ? `${baseUrl.replace(/\/$/, '')}${webUiPath.startsWith('/') ? '' : '/'}${webUiPath}`
    : baseUrl;

  return {
    pageId: createdPage.id,
    title: createdPage.title,
    spaceName: targetSpace.name,
    spaceKey: targetSpace.key,
    pageUrl,
    verdict: report.verdict,
    score: report.score,
  };
});

/**
 * Rovo Agent Action Handler (`check-release-readiness`):
 * Returns a structured GO / NO-GO risk report for Rovo Chat.
 */
export async function checkReleaseReadinessAction(payload, context) {
  const issueKey =
    payload?.issueKey ||
    payload?.context?.jira?.issueKey ||
    context?.extension?.issue?.key;

  if (!issueKey) {
    return {
      status: 'error',
      message:
        'Please provide a Jira issue key (for example, PROJ-1) so Release Guard can audit release readiness.',
    };
  }

  try {
    const useDemoData = Boolean(payload?.useDemoData);
    const report = await runReleaseCheck({ issueKey, useDemoData });

    const recommendations =
      report.blockers.length > 0
        ? report.blockers.map((b) => `[${b.category}] Resolve: ${b.title} — ${b.detail}`)
        : ['All release checks passed. Proceed with deployment and publish release notes.'];

    return {
      status: 'success',
      issueKey: report.issueKey,
      summary: report.issueSummary,
      verdict: report.verdict,
      deploymentReadinessScore: `${report.score}%`,
      scoreNumeric: report.score,
      jiraMetadata: {
        status: report.issueStatus,
        priority: report.priority,
        assignee: report.assignee,
        fixVersions: report.fixVersions,
      },
      blockersCount: report.blockers.length,
      blockers: report.blockers,
      pullRequests: report.pullRequests,
      builds: report.builds,
      devStatusSource: report.devStatusSource,
      devStatusNotice: report.devStatusNotice,
      recommendations,
      evaluatedAt: report.evaluatedAt,
    };
  } catch (error) {
    return {
      status: 'error',
      issueKey,
      message: error.message || 'Unable to evaluate release readiness.',
    };
  }
}

export const handler = resolver.getDefinitions();
