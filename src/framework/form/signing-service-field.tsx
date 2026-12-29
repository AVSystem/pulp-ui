import { i18n } from '@lingui/core';
import { t } from '@lingui/core/macro';
import { Button, FormSelect, FormSelectOption } from '@patternfly/react-core';
import { FormFieldHelper } from 'src/components';
import type { SigningServiceChoice } from 'src/entities/core/signing-service/model';
import {
  useServiceBeyondChoices,
  useSigningServiceChoices,
} from 'src/entities/core/signing-service/queries';
import {
  isSessionEnd,
  requestErrorStatus,
  requestErrorText,
} from 'src/utilities/request-error';

// How a signing service is named wherever it is chosen or shown: its name and,
// when the server reports one, the fingerprint of the key it signs with, so two
// services of one name pattern can be told apart by the key.
export function signingServiceLabel({
  name,
  pubkey_fingerprint,
}: SigningServiceChoice): string {
  return pubkey_fingerprint ? `${name} (${pubkey_fingerprint})` : name;
}

interface FieldProps {
  id: string;
  // The address of the service that is chosen, or null for none.
  value: string | null;
  onChange: (href: string | null) => void;
  isDisabled: boolean;
  // Whether the server refused this field's value, for the input's state.
  hasError?: boolean;
  // Whether none may be chosen. Where the server would sign without a choice
  // anyway, none would promise a result that cannot be had, so it is left out
  // and an empty value shows `emptyLabel`, which cannot be picked.
  allowNone?: boolean;
  // What none is called, "None" unless the field is about a result that is not
  // signed.
  noneLabel?: string;
  // What a service the account cannot read the name of is called.
  unreadableLabel?: string;
  // What an empty value is called where none is not offered.
  emptyLabel?: string;
}

// The choice of one signing service, or none, from the services the account may
// list. The value is the address of the service, which stays what the form holds
// until the user picks another.
//
// While the services are not known (still loading, refused or failed) the value
// is held as it is and cannot be changed: a select that offered only None would
// clear a service the user has not been able to see, and the form would send
// that. The value is shown as set, with the reason the name is not readable.
export const SigningServiceField = ({
  id,
  value,
  onChange,
  isDisabled,
  hasError = false,
  allowNone = true,
  noneLabel,
  unreadableLabel,
  emptyLabel,
}: FieldProps) => {
  const choices = useSigningServiceChoices();
  const beyond = useServiceBeyondChoices(value);
  const services = choices.data?.results;
  const none = noneLabel ?? t`None`;
  const unreadable = unreadableLabel ?? t`Set (name not readable)`;

  if (!services) {
    const refused =
      choices.isError && requestErrorStatus(choices.error) === 403;
    const reason = choices.isError ? requestErrorText(choices.error) : '';
    const failed =
      choices.isError &&
      !refused &&
      !choices.isFetching &&
      !isSessionEnd(choices.error);
    const label =
      refused || failed
        ? value
          ? unreadable
          : none
        : value
          ? t`Loading signing services...`
          : none;

    return (
      <>
        <FormSelect id={id} value={value ?? ''} isDisabled>
          <FormSelectOption value={value ?? ''} label={label} />
        </FormSelect>
        {refused ? (
          <FormFieldHelper>
            {t`Signing services cannot be listed with this account`}
          </FormFieldHelper>
        ) : null}
        {failed ? (
          <FormFieldHelper variant='error'>
            {t`Signing services could not be loaded: ${reason}`}{' '}
            <Button
              variant='link'
              isInline
              onClick={() => void choices.refetch()}
            >
              {t`Retry`}
            </Button>
          </FormFieldHelper>
        ) : null}
      </>
    );
  }

  const total = choices.data?.count ?? services.length;
  const offered = new Intl.NumberFormat(i18n.locale).format(services.length);

  return (
    <>
      <FormSelect
        id={id}
        value={value ?? ''}
        isDisabled={isDisabled}
        validated={hasError ? 'error' : 'default'}
        onChange={(_event, next) => onChange(next === '' ? null : next)}
      >
        {allowNone ? (
          <FormSelectOption value='' label={none} />
        ) : value ? null : (
          <FormSelectOption
            value=''
            label={emptyLabel ?? t`No default service`}
            isDisabled
          />
        )}
        {value && services.every((service) => service.pulp_href !== value) ? (
          beyond.service ? (
            <FormSelectOption
              value={value}
              label={signingServiceLabel(beyond.service)}
            />
          ) : (
            <FormSelectOption
              value={value}
              label={
                beyond.isLooking ? t`Loading signing services...` : unreadable
              }
              isDisabled
            />
          )
        ) : null}
        {services.map((service) => (
          <FormSelectOption
            key={service.pulp_href}
            value={service.pulp_href}
            label={signingServiceLabel(service)}
          />
        ))}
      </FormSelect>
      {total > services.length ? (
        <FormFieldHelper>
          {t`Only the first ${offered} signing services are offered.`}
        </FormFieldHelper>
      ) : null}
    </>
  );
};
