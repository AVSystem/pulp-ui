import { t } from '@lingui/core/macro';
import { Content, Title } from '@patternfly/react-core';
import { useEffect, useState } from 'react';
import { Alert, Spinner } from 'src/components';
import type { RepositoryBase } from 'src/entities/plugin/model';
import { useEntityList } from 'src/entities/plugin/queries';
import type { ContentTypeDef, PluginDescriptor } from '../descriptor';
import { ContentList, tabConfig } from '../detail/content-tab';
import type { FrameworkPlugin } from '../manifest';
import { PublishNow } from '../publish/publish-now';
import { type TaskEnd, readTaskToEnd } from '../task-end';

// How many units of a list the result shows at a time.
const RESULT_PAGE_SIZE = 5;

const VERSION_HREF = /\/versions\/\d+\/$/;

// The version the task made of the repository, if it made one: a copy that
// brings nothing new leaves the repository as it is.
function madeVersion(created: readonly string[], repository: string) {
  return created.find(
    (href) => href.startsWith(repository) && VERSION_HREF.test(href),
  );
}

interface Props {
  plugin: FrameworkPlugin;
  descriptor: PluginDescriptor;
  // The repository that got the content.
  repository: RepositoryBase;
  // The kind of content that was copied; its columns draw the lists.
  type: ContentTypeDef;
  // The copy task to wait for.
  task: string;
  // Whether the server refused the copy it was first asked for and the
  // repository's own change did it.
  refused: boolean;
  // Called when there is nothing more to do here.
  onDone: () => void;
}

// What follows a copy: it waits for the task to end, then says what the new
// version of the repository added and what it replaced, and offers to publish
// it. A task that made no version says that nothing new was added; a task that
// failed gives the server's reason.
export const CopyResult = ({
  plugin,
  descriptor,
  repository,
  type,
  task,
  refused,
  onDone,
}: Props) => {
  const [end, setEnd] = useState<TaskEnd | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void readTaskToEnd(task, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) {
        setEnd(result);
      }
    });
    return () => controller.abort();
  }, [task]);

  const version =
    end?.state === 'completed'
      ? madeVersion(end.created, repository.pulp_href)
      : undefined;

  return (
    <div data-cy='copy-result'>
      {end === null ? (
        <Content component='p'>
          <Spinner size='sm' /> {t`Waiting for the copy to finish.`}
        </Content>
      ) : null}
      {end?.state === 'failed' ? (
        <Alert isInline variant='danger' title={t`The copy failed`}>
          {end.reason}
        </Alert>
      ) : null}
      {end?.state === 'pending' ||
      end?.state === 'unknown' ||
      end?.state === 'unconfirmed' ? (
        <Alert
          isInline
          variant='warning'
          title={t`The state of the copy is not known`}
        >
          {t`The copy may still be running or may have finished. Its task is listed under Tasks.`}
        </Alert>
      ) : null}
      {end?.state === 'completed' && !version ? (
        <Content component='p' data-cy='copy-nothing-new'>
          {t`Nothing new was added: the target already holds these packages.`}
        </Content>
      ) : null}
      {version ? (
        <>
          <Part
            type={type}
            version={version}
            filter='repository_version_added'
            heading={t`Added`}
            none={t`Nothing was added.`}
          />
          <Part
            type={type}
            version={version}
            filter='repository_version_removed'
            heading={t`Replaced`}
            none={t`Nothing was replaced.`}
          />
        </>
      ) : null}
      {refused ? (
        <Content component='p' data-cy='copy-refused'>
          {t`The copy went through the repository's own change.`}
        </Content>
      ) : null}
      {version ? (
        <PublishNow
          plugin={plugin}
          descriptor={descriptor}
          repository={{ ...repository, latest_version_href: version }}
          onDone={onDone}
        />
      ) : null}
    </div>
  );
};

interface PartProps {
  type: ContentTypeDef;
  version: string;
  filter: 'repository_version_added' | 'repository_version_removed';
  heading: string;
  none: string;
}

// One list of the result: the units a version added or removed, in a small
// table, or a line that there are none.
const Part = ({ type, version, filter, heading, none }: PartProps) => {
  const count = useEntityList(type.entity, {
    [filter]: version,
    page_size: 1,
    fields: [...type.fields],
  } as Parameters<typeof type.entity.list>[0]);
  const [search, setSearch] = useState('?view=flat');
  const found = count.data?.count;

  return (
    <section>
      <Title headingLevel='h3' size='md'>
        {heading}
      </Title>
      {found === 0 ? <Content component='p'>{none}</Content> : null}
      {found !== undefined && found > 0 ? (
        <ContentList
          config={{
            ...tabConfig(type),
            defaultPageSize: RESULT_PAGE_SIZE,
            groupBy: undefined,
            detail: undefined,
          }}
          version={version}
          section={filter === 'repository_version_added' ? 'added' : 'removed'}
          label={heading}
          address={{ search, onChange: setSearch }}
        />
      ) : null}
      {count.isError && !count.isFetching ? (
        <Content component='p'>{t`The list could not be read.`}</Content>
      ) : null}
    </section>
  );
};
