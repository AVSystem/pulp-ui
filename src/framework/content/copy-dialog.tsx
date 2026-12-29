import { i18n } from '@lingui/core';
import { plural, t } from '@lingui/core/macro';
import {
  Button,
  Content,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '@patternfly/react-core';
import { useEffect, useId, useRef, useState } from 'react';
import { Alert, LoadingSpinner, Spinner } from 'src/components';
import type { AlertType } from 'src/components';
import type { RepositoryBase } from 'src/entities/plugin/model';
import { useEntity } from 'src/entities/plugin/queries';
import { handleDialogWriteError } from 'src/utilities/fail-alerts';
import { requestErrorText } from 'src/utilities/request-error';
import type {
  ContentTypeDef,
  CopyDef,
  CopyStarted,
  CopyUnit,
  PluginDescriptor,
  repositoryOf,
} from '../descriptor';
import type { FrameworkPlugin } from '../manifest';
import { CopyResult } from './copy-result';
import { withExtra } from './copy-units';
import { type RepositoryChoice, RepositoryPicker } from './repository-picker';
import { useStartCopy } from './use-start-copy';

type Entity = ReturnType<typeof repositoryOf>['entity'];

interface Props {
  plugin: FrameworkPlugin;
  descriptor: PluginDescriptor;
  // The repository the content is in; its latest version is the one shown.
  source: RepositoryBase;
  entity: Entity;
  // The kind of content that was ticked.
  type: ContentTypeDef;
  copy: CopyDef;
  // The units ticked on the Content tab.
  picked: readonly CopyUnit[];
  addAlert: (alert: AlertType) => void;
  // Called when the copy has been started, so the ticks can be cleared.
  onStarted: () => void;
  onClose: () => void;
}

// The dialog of "Copy to...": the units ticked in the repository that holds
// them, a repository of the plugin to copy them into, and then what the copy
// made of that repository. The source is always the version the tab shows.
export const CopyToDialog = ({
  plugin,
  descriptor,
  source,
  entity,
  type,
  copy,
  picked,
  addAlert,
  onStarted,
  onClose,
}: Props) => {
  const copier = useStartCopy(copy, entity);
  const labelId = useId();
  const sending = useRef(false);
  // The controller is made by the effect, not by the first render: under
  // StrictMode the effect is cleaned up and run again with the same refs, and a
  // controller made earlier would stay aborted.
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    return () => controller.abort();
  }, []);
  const [target, setTarget] = useState<RepositoryChoice | null>(null);
  const [started, setStarted] = useState<
    (CopyStarted & { target: RepositoryChoice }) | null
  >(null);
  // The units the plugin's hint added to the ticked ones.
  const [extra, setExtra] = useState<CopyUnit[]>([]);
  const units = withExtra(picked, extra);
  const Hint = copy.hint;
  const sourceVersion = source.latest_version_href;
  const count = units.length;
  const sourceName = source.name;

  async function send() {
    if (sending.current || !target || !sourceVersion) {
      return;
    }
    sending.current = true;
    try {
      const result = await copier.start({
        sourceVersion,
        target,
        content: units,
        signal: abort.current?.signal,
      });
      onStarted();
      setStarted({ ...result, target });
    } catch (error) {
      handleDialogWriteError(
        t`Failed to copy to repository "${target.name}"`,
        onClose,
        addAlert,
      )(error);
    } finally {
      sending.current = false;
    }
  }

  return (
    <Modal aria-labelledby={labelId} isOpen onClose={onClose} variant='large'>
      <ModalHeader labelId={labelId} title={t`Copy to another repository`} />
      <ModalBody>
        {started ? (
          <Result
            plugin={plugin}
            descriptor={descriptor}
            entity={entity}
            type={type}
            started={started}
            onDone={onClose}
          />
        ) : (
          <>
            <Content component='p'>
              {plural(count, {
                one: `Copy # selected item from "${sourceName}" to another repository. The target gets a new latest version that holds the content it has now and the content you copy.`,
                other: `Copy # selected items from "${sourceName}" to another repository. The target gets a new latest version that holds the content it has now and the content you copy.`,
              })}
            </Content>
            <Content component='p' data-cy='copy-note'>
              {i18n._(copy.note)}
            </Content>
            <RepositoryPicker
              entity={entity}
              label={t`Repository to copy to`}
              exclude={source.pulp_href}
              selected={target}
              onChoose={setTarget}
            />
            {Hint && sourceVersion ? (
              <Hint
                sourceVersion={sourceVersion}
                selected={units}
                onAdd={(unit) => setExtra((now) => withExtra(now, [unit]))}
              />
            ) : null}
          </>
        )}
      </ModalBody>
      <ModalFooter>
        {started ? null : (
          <Button
            key='copy'
            variant='primary'
            isDisabled={!target || count === 0 || copier.isPending}
            onClick={() => void send()}
          >
            {t`Copy`}
            {copier.isPending ? <Spinner size='sm' /> : null}
          </Button>
        )}
        <Button key='close' variant='link' onClick={onClose}>
          {started ? t`Close` : t`Cancel`}
        </Button>
      </ModalFooter>
    </Modal>
  );
};

interface ResultProps {
  plugin: FrameworkPlugin;
  descriptor: PluginDescriptor;
  entity: Entity;
  type: ContentTypeDef;
  started: CopyStarted & { target: RepositoryChoice };
  onDone: () => void;
}

// What the copy made of the target. The whole repository is read for Publish
// now, which publishes with the repository's own settings.
const Result = ({
  plugin,
  descriptor,
  entity,
  type,
  started,
  onDone,
}: ResultProps) => {
  const target = useEntity(entity, started.target.pulp_href);

  if (target.data) {
    return (
      <CopyResult
        plugin={plugin}
        descriptor={descriptor}
        repository={target.data}
        type={type}
        task={started.task}
        refused={started.refused}
        onDone={onDone}
      />
    );
  }

  return target.isError && !target.isFetching ? (
    <Alert
      isInline
      variant='danger'
      title={t`The repository could not be read`}
    >
      {requestErrorText(target.error)}
    </Alert>
  ) : (
    <LoadingSpinner />
  );
};
