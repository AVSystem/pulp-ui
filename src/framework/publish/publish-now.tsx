import { t } from '@lingui/core/macro';
import { Button, Content } from '@patternfly/react-core';
import { useState } from 'react';
import { Alert, Spinner } from 'src/components';
import type { RepositoryBase } from 'src/entities/plugin/model';
import { entityKeys } from 'src/entities/plugin/queries';
import { useSessionQuery } from 'src/query/use-session-query';
import type { PluginDescriptor, PublishPreset } from '../descriptor';
import type { FrameworkPlugin } from '../manifest';
import { PublishDialog } from './publish-dialog';
import { useMayPublish } from './use-may-publish';

interface Props {
  plugin: FrameworkPlugin;
  descriptor: PluginDescriptor;
  repository: RepositoryBase;
  // Called when the user has no more to do here: after Skip, and when the
  // publish dialog has gone away because a publish was accepted or the user
  // closed it.
  onDone: () => void;
}

// What follows a change that leaves a new version unpublished: a line that says
// so and two buttons. Publish now opens the publish dialog with the settings
// of the repository's newest publication, so the new version is published the
// way the last one was; Skip leaves it, and the warning about the stale
// publication stays where it is. Nothing is drawn for a user who may not add
// publications, whom the server would refuse.
export const PublishNow = ({
  plugin,
  descriptor,
  repository,
  onDone,
}: Props) => {
  const mayPublish = useMayPublish(plugin, descriptor);
  const [pressed, setPressed] = useState(false);
  const kind = descriptor.publication;
  const { pulp_href: href } = repository;

  // Read when Publish now is pressed, never before and never from an earlier
  // press: the last settings are those of the moment the user decides, and
  // nothing is kept once the screen is gone.
  const last = useSessionQuery<PublishPreset | null>({
    queryKey: [
      ...entityKeys({ app: plugin, object: 'publication' }).all,
      'last-settings',
      href,
    ],
    queryFn: ({ signal }) =>
      kind?.lastSettings ? kind.lastSettings(href, { signal }) : null,
    enabled: pressed,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  if (!mayPublish || !kind) {
    return null;
  }

  if (pressed && last.isSuccess && !last.isFetching) {
    const preset = last.data ?? undefined;

    return (
      <PublishDialog
        descriptor={descriptor}
        repository={repository}
        preset={preset}
        intro={
          preset
            ? t`Uses the settings of the last publication`
            : t`This repository has no earlier publication, so the default settings are offered.`
        }
        onClose={onDone}
      />
    );
  }

  const reading = pressed && !last.isError;

  return (
    <>
      <Content component='p'>
        {t`This repository has a new version that no distribution serves until it is published.`}
      </Content>
      {last.isError ? (
        <Alert
          isInline
          variant='danger'
          title={t`The settings of the last publication could not be read`}
        >
          {t`Press Publish now to try again, or skip and publish from the repository.`}
        </Alert>
      ) : null}
      <Button
        variant='primary'
        isDisabled={reading}
        onClick={() => {
          if (last.isError) {
            void last.refetch();
          } else {
            setPressed(true);
          }
        }}
      >
        {t`Publish now`}
        {reading ? <Spinner size='sm' /> : null}
      </Button>{' '}
      <Button variant='link' isDisabled={reading} onClick={onDone}>
        {t`Skip`}
      </Button>
    </>
  );
};
