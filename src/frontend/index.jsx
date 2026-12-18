import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  Code,
  DynamicTable,
  Heading,
  Inline,
  Link,
  LoadingButton,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Toggle,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const PR_HEAD = {
  cells: [
    { key: 'id', content: 'PR', isSortable: true },
    { key: 'title', content: 'Pull Request', isSortable: true },
    { key: 'branches', content: 'Branches' },
    { key: 'author', content: 'Author' },
    { key: 'status', content: 'Status', isSortable: true },
  ],
};

const BUILD_HEAD = {
  cells: [
    { key: 'number', content: 'Build #' },
    { key: 'name', content: 'CI/CD Pipeline', isSortable: true },
    { key: 'state', content: 'Status', isSortable: true },
  ],
};

function getPrAppearance(status) {
  switch (status) {
    case 'MERGED':
      return 'success';
    case 'OPEN':
      return 'warning';
    case 'DECLINED':
      return 'danger';
    default:
      return 'neutral';
  }
}

function getBuildAppearance(state) {
  switch (state) {
    case 'SUCCESSFUL':
      return 'success';
    case 'FAILED':
    case 'STOPPED':
      return 'danger';
    case 'INPROGRESS':
    case 'PENDING':
      return 'information';
    default:
      return 'neutral';
  }
}

function getProgressAppearance(score, verdict) {
  if (verdict === 'GO' && score >= 80) {
    return 'success';
  }
  return 'default';
}

const App = () => {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;

  const [report, setReport] = useState(null);
  const [spaces, setSpaces] = useState([]);
  const [selectedSpaceId, setSelectedSpaceId] = useState(null);
  const [useDemoData, setUseDemoData] = useState(false);
  const [demoScenario, setDemoScenario] = useState('blocked');

  const [isLoading, setIsLoading] = useState(true);
  const [isPublishing, setIsPublishing] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [publishedPage, setPublishedPage] = useState(null);

  const loadReadiness = useCallback(
    async (demoEnabled, scenario) => {
      if (!issueKey) {
        return;
      }

      setIsLoading(true);
      setErrorMessage(null);

      try {
        const result = await invoke('getReleaseReadiness', {
          issueKey,
          useDemoData: demoEnabled,
          demoScenario: scenario,
        });
        setReport(result);
      } catch (err) {
        setErrorMessage(err?.message || 'Failed to evaluate release readiness.');
      } finally {
        setIsLoading(false);
      }
    },
    [issueKey]
  );

  useEffect(() => {
    if (!issueKey) {
      return;
    }

    loadReadiness(useDemoData, demoScenario);
  }, [issueKey, useDemoData, demoScenario, loadReadiness]);

  useEffect(() => {
    invoke('getConfluenceSpaces')
      .then((res) => {
        const list = res?.spaces || [];
        setSpaces(list);
        if (list.length > 0) {
          setSelectedSpaceId((prev) => prev || list[0].id);
        }
      })
      .catch(() => {
        // Space selector stays hidden if user lacks Confluence access; publish button still surfaces clear feedback.
      });
  }, []);

  const handleToggleDemoData = () => {
    setUseDemoData((prev) => !prev);
  };

  const handleToggleDemoScenario = () => {
    setDemoScenario((prev) => (prev === 'blocked' ? 'ready' : 'blocked'));
  };

  const handleGenerateReleaseNotes = async () => {
    if (!issueKey) {
      return;
    }

    setIsPublishing(true);
    setErrorMessage(null);

    try {
      const created = await invoke('createReleaseNotes', {
        issueKey,
        useDemoData,
        demoScenario,
        spaceId: selectedSpaceId,
      });
      setPublishedPage(created);
    } catch (err) {
      setErrorMessage(
        err?.message || 'Failed to publish Release Notes page to Confluence.'
      );
    } finally {
      setIsPublishing(false);
    }
  };

  if (!context || (!report && isLoading)) {
    return (
      <Box padding="space.200">
        <Inline space="space.150" alignBlock="center">
          <Spinner size="medium" />
          <Text>Auditing Jira, Bitbucket PRs, and CI builds...</Text>
        </Inline>
      </Box>
    );
  }

  const prRows = (report?.pullRequests || []).map((pr) => ({
    key: pr.id,
    cells: [
      {
        key: `id-${pr.id}`,
        content: pr.url ? (
          <Link href={pr.url} openNewTab={true}>
            {pr.id}
          </Link>
        ) : (
          <Code>{pr.id}</Code>
        ),
      },
      {
        key: `title-${pr.id}`,
        content: <Text>{pr.title}</Text>,
      },
      {
        key: `branches-${pr.id}`,
        content: (
          <Text>
            <Code>{pr.sourceBranch}</Code> &rarr; <Code>{pr.destinationBranch}</Code>
          </Text>
        ),
      },
      {
        key: `author-${pr.id}`,
        content: <Text>{pr.author}</Text>,
      },
      {
        key: `status-${pr.id}`,
        content: (
          <Lozenge appearance={getPrAppearance(pr.status)}>{pr.status}</Lozenge>
        ),
      },
    ],
  }));

  const buildRows = (report?.builds || []).map((build) => ({
    key: build.id,
    cells: [
      {
        key: `num-${build.id}`,
        content: build.url ? (
          <Link href={build.url} openNewTab={true}>
            {build.buildNumber}
          </Link>
        ) : (
          <Code>{build.buildNumber}</Code>
        ),
      },
      {
        key: `name-${build.id}`,
        content: <Text>{build.name}</Text>,
      },
      {
        key: `state-${build.id}`,
        content: (
          <Lozenge appearance={getBuildAppearance(build.state)}>
            {build.state}
          </Lozenge>
        ),
      },
    ],
  }));

  const spaceOptions = spaces.map((s) => ({
    label: `${s.name} (${s.key})`,
    value: s.id,
  }));

  const selectedSpaceOption =
    spaceOptions.find((opt) => opt.value === selectedSpaceId) || null;

  return (
    <Box padding="space.200">
      <Stack space="space.250">
        {/* Top Score & GO / NO-GO Header */}
        <Box backgroundColor="color.background.neutral" padding="space.200">
          <Stack space="space.150">
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Inline space="space.100" alignBlock="center">
                <Heading as="h3">Release Guard AI</Heading>
                <Code>{report?.issueKey || issueKey}</Code>
              </Inline>

              <Inline space="space.100" alignBlock="center">
                <Lozenge
                  appearance={report?.verdict === 'GO' ? 'success' : 'danger'}
                >
                  {report?.verdict || 'NO-GO'}
                </Lozenge>
                <Lozenge
                  appearance={report?.verdict === 'GO' ? 'success' : 'neutral'}
                >
                  {report ? `${report.score}%` : '--'}
                </Lozenge>
              </Inline>
            </Inline>

            <Stack space="space.075">
              <Inline spread="space-between" alignBlock="center">
                <Text>
                  <Text as="strong">Deployment Readiness Score:</Text>{' '}
                  {report ? `${report.score}%` : 'Calculating...'}
                </Text>
                <Text>
                  Owner: <Text as="strong">{report?.assignee || 'Unassigned'}</Text> |
                  Status: <Text as="strong">{report?.issueStatus || 'Unknown'}</Text>
                </Text>
              </Inline>
              <ProgressBar
                ariaLabel={`Deployment Readiness Score ${report?.score ?? 0}%`}
                value={(report?.score ?? 0) / 100}
                appearance={getProgressAppearance(
                  report?.score ?? 0,
                  report?.verdict
                )}
              />
            </Stack>

            {/* Controls Row: Demo Toggle + Refresh */}
            <Inline spread="space-between" alignBlock="center" shouldWrap>
              <Inline space="space.150" alignBlock="center">
                <Inline space="space.075" alignBlock="center">
                  <Toggle
                    id="demo-data-toggle"
                    label="Load Demo Data"
                    isChecked={useDemoData}
                    onChange={handleToggleDemoData}
                  />
                  <Text weight="bold">Load Demo Data</Text>
                </Inline>
                {useDemoData && (
                  <Button appearance="subtle" onClick={handleToggleDemoScenario}>
                    {demoScenario === 'blocked'
                      ? 'Switch to Ready (GO) Demo'
                      : 'Switch to Blocked (NO-GO) Demo'}
                  </Button>
                )}
              </Inline>

              <Button
                appearance="default"
                isDisabled={isLoading}
                onClick={() => loadReadiness(useDemoData, demoScenario)}
              >
                {isLoading ? 'Refreshing...' : 'Re-evaluate'}
              </Button>
            </Inline>
          </Stack>
        </Box>

        {/* Error Alert */}
        {errorMessage && (
          <SectionMessage appearance="error" title="Action Failed">
            <Text>{errorMessage}</Text>
          </SectionMessage>
        )}

        {/* Bitbucket / Demo Notice */}
        {report?.devStatusNotice && (
          <SectionMessage
            appearance={useDemoData ? 'discovery' : 'information'}
            title={useDemoData ? 'Demo Data Active' : 'Bitbucket Integration Status'}
          >
            <Text>{report.devStatusNotice}</Text>
          </SectionMessage>
        )}

        {/* Release Blockers */}
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Heading as="h4">Release Blockers</Heading>
            <Badge
              appearance={
                (report?.blockers?.length || 0) === 0 ? 'success' : 'danger'
              }
            >
              {report?.blockers?.length || 0}
            </Badge>
          </Inline>

          {report?.blockers?.length === 0 ? (
            <SectionMessage appearance="success" title="All Deployment Gates Passed">
              <Text>
                No unresolved Jira blockers, unmerged PRs, or failing CI builds were
                detected for {report.issueKey}.
              </Text>
            </SectionMessage>
          ) : (
            <Stack space="space.100">
              {(report?.blockers || []).map((blocker) => (
                <SectionMessage
                  key={blocker.id}
                  appearance={
                    blocker.severity === 'critical' ? 'error' : 'warning'
                  }
                  title={`[${blocker.category}] ${blocker.title} (-${blocker.penalty}%)`}
                >
                  <Text>{blocker.detail}</Text>
                </SectionMessage>
              ))}
            </Stack>
          )}
        </Stack>

        {/* Linked Bitbucket Pull Requests */}
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Heading as="h4">Linked Bitbucket Pull Requests</Heading>
            <Badge appearance="neutral">
              {report?.pullRequests?.length || 0}
            </Badge>
          </Inline>
          <DynamicTable
            caption="Bitbucket Pull Requests"
            head={PR_HEAD}
            rows={prRows}
            rowsPerPage={5}
            isLoading={isLoading}
            emptyView={
              <Text>
                No Bitbucket pull requests linked. Toggle "Load Demo Data" above to
                preview PR audit checks.
              </Text>
            }
          />
        </Stack>

        {/* CI/CD Build Statuses */}
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Heading as="h4">CI/CD Build Statuses</Heading>
            <Badge appearance="neutral">{report?.builds?.length || 0}</Badge>
          </Inline>
          <DynamicTable
            caption="CI/CD Build Statuses"
            head={BUILD_HEAD}
            rows={buildRows}
            rowsPerPage={5}
            isLoading={isLoading}
            emptyView={
              <Text>
                No CI/CD builds found. Toggle "Load Demo Data" above to preview
                pipeline checks.
              </Text>
            }
          />
        </Stack>

        {/* Confluence Release Notes Generator */}
        <Box backgroundColor="color.background.neutral" padding="space.200">
          <Stack space="space.150">
            <Heading as="h4">Confluence Release Notes</Heading>

            <Inline space="space.150" alignBlock="center" shouldWrap>
              {spaceOptions.length > 0 && (
                <Select
                  inputId="confluence-space-select"
                  options={spaceOptions}
                  value={selectedSpaceOption}
                  onChange={(option) => setSelectedSpaceId(option?.value || null)}
                  placeholder="Select Confluence space"
                />
              )}

              <LoadingButton
                appearance="primary"
                isLoading={isPublishing}
                isDisabled={isLoading}
                onClick={handleGenerateReleaseNotes}
              >
                Generate Release Notes in Confluence
              </LoadingButton>
            </Inline>

            {publishedPage && (
              <SectionMessage
                appearance="success"
                title="Release Notes Published to Confluence"
              >
                <Stack space="space.075">
                  <Text>
                    Created <Text as="strong">{publishedPage.title}</Text> in space{' '}
                    <Text as="strong">{publishedPage.spaceName}</Text>.
                  </Text>
                  {publishedPage.pageUrl && (
                    <Link href={publishedPage.pageUrl} openNewTab={true}>
                      Open Confluence Release Notes Page
                    </Link>
                  )}
                </Stack>
              </SectionMessage>
            )}
          </Stack>
        </Box>
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
