import { t } from '@lingui/core/macro';
import { FormSelect, FormSelectOption, Skeleton } from '@patternfly/react-core';
import type { SigningServiceChoice } from 'src/entities/core/signing-service/model';
import { useSigningServiceChoices } from 'src/entities/core/signing-service/queries';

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
}

// The choice of one signing service, or none, from the services the account may
// list. The value is the address of the service, which stays what the form holds
// until the user picks another.
export const SigningServiceField = ({
  id,
  value,
  onChange,
  isDisabled,
  hasError = false,
}: FieldProps) => {
  const choices = useSigningServiceChoices();
  const services = choices.data?.results;

  // Until the services are known, the value is held as it is and cannot be
  // changed: a form that offered only None would clear a service the user has
  // not been able to see.
  if (!services) {
    return (
      <FormSelect id={id} value={value ?? ''} isDisabled>
        <FormSelectOption
          value={value ?? ''}
          label={value ? t`Set (name not readable)` : t`None`}
        />
      </FormSelect>
    );
  }

  return (
    <FormSelect
      id={id}
      value={value ?? ''}
      isDisabled={isDisabled}
      validated={hasError ? 'error' : 'default'}
      onChange={(_event, next) => onChange(next === '' ? null : next)}
    >
      <FormSelectOption value='' label={t`None`} />
      {value && services.every((service) => service.pulp_href !== value) ? (
        <FormSelectOption
          value={value}
          label={t`Set (name not readable)`}
          isDisabled
        />
      ) : null}
      {services.map((service) => (
        <FormSelectOption
          key={service.pulp_href}
          value={service.pulp_href}
          label={signingServiceLabel(service)}
        />
      ))}
    </FormSelect>
  );
};

interface NameProps {
  // The address of the signing service, or null or empty for none.
  href: string | null | undefined;
}

// The signing service a repository has, by name and fingerprint, for a screen
// that shows it. None says there is none; a service the account cannot read the
// name of is still shown as set.
export const SigningServiceName = ({ href }: NameProps) =>
  href ? <NamedSigningService href={href} /> : <>{t`None`}</>;

const NamedSigningService = ({ href }: { href: string }) => {
  const choices = useSigningServiceChoices();

  if (choices.isPending) {
    return <Skeleton width='40%' />;
  }

  const found = choices.data?.results.find(
    (service) => service.pulp_href === href,
  );

  return <>{found ? signingServiceLabel(found) : t`Set (name not readable)`}</>;
};
