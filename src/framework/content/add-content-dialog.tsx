import { i18n } from '@lingui/core';
import { plural, t } from '@lingui/core/macro';
import {
  Button,
  Content,
  FormGroup,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  TextInput,
  ToggleGroup,
  ToggleGroupItem,
} from '@patternfly/react-core';
import { useEffect, useId, useRef, useState } from 'react';
import {
  type AlertType,
  EmptyStateNoData,
  LoadingSpinner,
  Spinner,
} from 'src/components';
import { versionNumberOf } from 'src/entities/href';
import type { RepositoryBase } from 'src/entities/plugin/model';
import {
  useModifyRepository,
  useRepositoryVersion,
} from 'src/entities/plugin/queries';
import {
  type ModifyBody,
  addContentBody,
} from 'src/entities/plugin/repository';
import { handleDialogWriteError } from 'src/utilities/fail-alerts';
import { isSessionEnd, requestErrorText } from 'src/utilities/request-error';
import { taskAlert } from 'src/utilities/task-alert';
import type {
  ContentTypeDef,
  CopyDef,
  CopyStarted,
  CopyUnit,
  PluginDescriptor,
  repositoryOf,
} from '../descriptor';
import { ContentList, tabConfig } from '../detail/content-tab';
import type { FrameworkPlugin } from '../manifest';
import { useWatchTask } from '../watched-tasks';
import { CopyResult } from './copy-result';
import { withExtra } from './copy-units';
import { type RepositoryChoice, RepositoryPicker } from './repository-picker';
import { useStartCopy } from './use-start-copy';

const DIGITS = /^(0|[1-9][0-9]*)$/;

type Entity = ReturnType<typeof repositoryOf>['entity'];

type Source = RepositoryChoice;

interface Props {
  plugin: FrameworkPlugin;
  descriptor: PluginDescriptor;
  // The repository that gets the content.
  repository: RepositoryBase;
  // The plugin's repository entity: it lists the repositories to choose from
  // and changes the repository's content.
  entity: Entity;
  // The kinds of content the plugin's repositories hold.
  types: readonly ContentTypeDef[];
  // Set when the plugin adds content by copying it from the other repository.
  copy?: CopyDef;
  addAlert: (alert: AlertType) => void;
  onClose: () => void;
}

// The content of one version of another repository of the plugin, to tick and
// add to this repository. The server checks that the units exist and not who
// may read them, so the choice offers only the repositories the user can read
// through the plugin's own repository list; no other repository and no other
// plugin can be reached from here.
export const AddContentDialog = ({
  plugin,
  descriptor,
  repository,
  entity,
  types,
  copy,
  addAlert,
  onClose,
}: Props) => {
  const modify = useModifyRepository<ModifyBody>(entity);
  const copier = useStartCopy(copy, entity);
  const [started, setStarted] = useState<CopyStarted | null>(null);
  // A request still on its way is dropped when the dialog goes away.
  // The controller is made by the effect, not by the first render: under
  // StrictMode the effect is cleaned up and run again with the same refs, and a
  // controller made earlier would stay aborted.
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    abort.current = controller;
    return () => controller.abort();
  }, []);
  const { watch } = useWatchTask();
  const labelId = useId();
  const sending = useRef(false);
  const repositoryName = repository.name;

  const [source, setSource] = useState<Source | null>(null);
  const [number, setNumber] = useState('');
  const [typeId, setTypeId] = useState(types[0]?.id);
  const type = types.find(({ id }) => id === typeId) ?? types[0];

  const choose = (next: Source | null) => {
    setSource(next);
    const latest = versionNumberOf(next?.latest_version_href);
    setNumber(latest === null ? '' : String(latest));
  };

  async function add(
    rows: readonly { pulp_href: string }[],
    clear: () => void,
    sourceVersion: string,
  ) {
    if (sending.current) {
      return;
    }
    sending.current = true;
    try {
      if (copy) {
        // The dialog stays and shows what the copy made of the repository.
        setStarted(
          await copier.start({
            sourceVersion,
            target: repository,
            content: rows.map((row) => ({
              href: row.pulp_href,
              row: row as Record<string, unknown>,
            })),
            signal: abort.current?.signal,
          }),
        );
        clear();
        return;
      }
      const task = await modify.mutateAsync({
        href: repository.pulp_href,
        body: addContentBody(rows.map((row) => row.pulp_href)),
      });
      // The root follows the task to its end wherever the user is by then; the
      // repository and its content are read again then.
      watch({
        href: task,
        label: t`Addition of content to ${repositoryName}`,
        resource: {
          app: entity.app,
          object: entity.object,
          href: repository.pulp_href,
        },
      });
      addAlert(
        taskAlert(
          task,
          t`Addition started for repository "${repositoryName}".`,
        ),
      );
      clear();
      onClose();
    } catch (error) {
      handleDialogWriteError(
        copy
          ? t`Failed to copy to repository "${repositoryName}"`
          : t`Failed to add content to repository "${repositoryName}"`,
        onClose,
        addAlert,
      )(error);
    } finally {
      sending.current = false;
    }
  }

  const latest = versionNumberOf(source?.latest_version_href);
  const wanted = DIGITS.test(number.trim()) ? Number(number.trim()) : null;

  return (
    <Modal aria-labelledby={labelId} isOpen onClose={onClose} variant='large'>
      <ModalHeader
        labelId={labelId}
        title={copy ? i18n._(copy.actionLabel) : t`Add content`}
      />
      <ModalBody>
        {started ? (
          <CopyResult
            plugin={plugin}
            descriptor={descriptor}
            repository={repository}
            type={type}
            task={started.task}
            refused={started.refused}
            onDone={onClose}
          />
        ) : (
          <>
            <Content component='p'>
              {t`Choose a repository and a version of it, then tick the content to copy into "${repositoryName}". The repository gets a new latest version that holds the content it has now and the content you add.`}
            </Content>
            {copy ? (
              <Content component='p' data-cy='copy-note'>
                {i18n._(copy.note)}
              </Content>
            ) : null}
            <RepositoryPicker
              entity={entity}
              label={t`Repository to take content from`}
              exclude={repository.pulp_href}
              selected={source}
              onChoose={choose}
            />
            {source && latest === null ? (
              <Content component='p'>{t`This repository has no version.`}</Content>
            ) : null}
            {source && latest !== null ? (
              <>
                <FormGroup label={t`Version`} fieldId='source-version'>
                  <TextInput
                    id='source-version'
                    type='number'
                    min={0}
                    aria-label={t`Version`}
                    value={number}
                    onChange={(_event, value) => setNumber(value)}
                    style={{ maxWidth: '10rem' }}
                  />
                </FormGroup>
                {types.length > 1 ? (
                  <ToggleGroup aria-label={t`Content type`}>
                    {types.map(({ id, label }) => (
                      <ToggleGroupItem
                        key={id}
                        text={i18n._(label)}
                        buttonId={`add-content-type-${id}`}
                        isSelected={id === type.id}
                        onChange={() => setTypeId(id)}
                      />
                    ))}
                  </ToggleGroup>
                ) : null}
                {wanted === null ? (
                  <Content component='p'>
                    {t`Enter the number of a version of "${source.name}".`}
                  </Content>
                ) : (
                  <Browser
                    key={`${source.pulp_href}|${wanted}|${type.id}`}
                    entity={entity}
                    source={source}
                    number={wanted}
                    type={type}
                    isAdding={modify.isPending || copier.isPending}
                    hint={copy?.hint}
                    onAdd={add}
                  />
                )}
              </>
            ) : null}
          </>
        )}
      </ModalBody>
      <ModalFooter>
        <Button key='close' variant='link' onClick={onClose}>
          {started ? t`Close` : t`Cancel`}
        </Button>
      </ModalFooter>
    </Modal>
  );
};

interface BrowserProps {
  hint?: CopyDef['hint'];
  entity: Entity;
  source: Source;
  number: number;
  type: ContentTypeDef;
  isAdding: boolean;
  onAdd: (
    rows: readonly { pulp_href: string }[],
    clear: () => void,
    sourceVersion: string,
  ) => void;
}

// The content of one version of the source, found by its number, with the
// check boxes of the page and the one action that adds what is ticked.
const Browser = ({
  hint: Hint,
  entity,
  source,
  number,
  type,
  isAdding,
  onAdd,
}: BrowserProps) => {
  const query = useRepositoryVersion(entity, source.pulp_href, number);
  const [search, setSearch] = useState('');
  // The units the plugin's hint added to the ticked ones.
  const [extra, setExtra] = useState<CopyUnit[]>([]);
  const version = query.data;
  const name = source.name;

  if (version === null) {
    return (
      <EmptyStateNoData
        title={t`This repository has no version ${number}.`}
        description={t`Enter the number of a version of "${name}".`}
      />
    );
  }
  if (!version) {
    return query.isError && !isSessionEnd(query.error) && !query.isFetching ? (
      <Content component='p'>
        {t`The version could not be read: ${requestErrorText(query.error)}`}{' '}
        <Button variant='link' isInline onClick={() => void query.refetch()}>
          {t`Retry`}
        </Button>
      </Content>
    ) : (
      <LoadingSpinner />
    );
  }

  const units = (picked: readonly { pulp_href: string }[]) =>
    withExtra(
      picked.map((row) => ({
        href: row.pulp_href,
        row: row as Record<string, unknown>,
      })),
      extra,
    );

  return (
    <ContentList
      config={tabConfig(type)}
      version={version.pulp_href}
      address={{ search, onChange: setSearch }}
      selecting={{
        actions: (picked, clear) => {
          const total = units(picked).length;

          return (
            <Button
              variant='primary'
              isDisabled={total === 0 || isAdding}
              onClick={() =>
                onAdd(
                  units(picked).map(({ href, row }) => ({
                    ...row,
                    pulp_href: href,
                  })),
                  () => {
                    clear();
                    setExtra([]);
                  },
                  version.pulp_href,
                )
              }
            >
              {plural(total, {
                one: 'Add # item',
                other: 'Add # items',
              })}
              {isAdding && <Spinner size='sm' />}
            </Button>
          );
        },
        notice: Hint
          ? (picked) => (
              <Hint
                sourceVersion={version.pulp_href}
                selected={units(picked)}
                onAdd={(unit) => setExtra((now) => withExtra(now, [unit]))}
              />
            )
          : undefined,
      }}
    />
  );
};
