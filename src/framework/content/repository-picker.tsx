import { t } from '@lingui/core/macro';
import { Button, FormGroup } from '@patternfly/react-core';
import { useRef, useState } from 'react';
import { Spinner, Typeahead } from 'src/components';
import { useEntityList } from 'src/entities/plugin/queries';
import { isSessionEnd, requestErrorText } from 'src/utilities/request-error';
import type { repositoryOf } from '../descriptor';
import { useSettled } from '../use-settled';

// How many repositories the field offers at a time; the text typed narrows them
// on the server.
const CHOICES = 20;

// How long typing pauses before the repositories are searched for the text.
const SEARCH_PAUSE_MS = 250;

type Entity = ReturnType<typeof repositoryOf>['entity'];

// A repository of the plugin, as far as a choice needs it.
export interface RepositoryChoice {
  pulp_href: string;
  name: string;
  latest_version_href?: string | null;
}

interface Props {
  entity: Entity;
  label: string;
  // The repository that is not offered: the one the content is already in.
  exclude: string;
  selected: RepositoryChoice | null;
  onChoose: (repository: RepositoryChoice | null) => void;
}

// A field that finds a repository of the plugin by name. The choice is made
// among the repositories the user can read through the plugin's own repository
// list, so no other repository and no other plugin can be reached from here.
export const RepositoryPicker = ({
  entity,
  label,
  exclude,
  selected,
  onChoose,
}: Props) => {
  const [typed, setTyped] = useState('');
  const search = useSettled(typed.trim(), SEARCH_PAUSE_MS);

  const found = useEntityList(entity, {
    ...(search ? { name__icontains: search } : {}),
    page_size: CHOICES,
    sort: 'name',
    fields: ['pulp_href', 'name', 'latest_version_href'],
  });
  // The list that was shown stays until the next one has arrived.
  const shown = useRef<RepositoryChoice[]>([]);
  if (found.data) {
    shown.current = found.data.results;
  }
  const choices = shown.current.filter(
    ({ pulp_href }) => pulp_href !== exclude,
  );
  const failed =
    found.isError && !found.isFetching && !isSessionEnd(found.error);

  return (
    <FormGroup label={label} fieldId='source'>
      <div data-cy='source'>
        <Typeahead
          loadResults={setTyped}
          onClear={() => onChoose(null)}
          onSelect={(_event, name) => {
            const match = choices.find((choice) => choice.name === name);
            if (match) {
              onChoose(match);
            }
          }}
          placeholderText={t`Select a repository`}
          results={choices.map(({ name, pulp_href }) => ({
            name,
            id: pulp_href,
          }))}
          selections={
            selected ? [{ name: selected.name, id: selected.pulp_href }] : []
          }
        />
        {found.isPending ? <Spinner size='sm' /> : null}
        {failed ? (
          <span>
            {t`Failed to load repositories: ${requestErrorText(found.error)}`}{' '}
            <Button
              variant='link'
              isInline
              onClick={() => void found.refetch()}
            >
              {t`Retry`}
            </Button>
          </span>
        ) : null}
      </div>
    </FormGroup>
  );
};
