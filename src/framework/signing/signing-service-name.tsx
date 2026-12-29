import { t } from '@lingui/core/macro';
import { Skeleton } from '@patternfly/react-core';
import {
  useServiceBeyondChoices,
  useSigningServiceChoices,
} from 'src/entities/core/signing-service/queries';
import { signingServiceLabel } from '../form/signing-service-field';

interface Props {
  // The address of the signing service, or null or empty for none.
  href: string | null | undefined;
  // What is said when there is no address: "None" for a service a repository
  // has, another word where the absence means something else (a publication
  // that never recorded the service that signed it).
  none?: string;
}

// The signing service of a repository or a publication, by name and
// fingerprint, for a screen that shows it. A service the account cannot read
// the name of is still shown as set. Every use reads the same list of
// services, once, so a page of rows asks the server once. A service that is
// not on the first page of that list is read by its address.
export const SigningServiceName = ({ href, none }: Props) =>
  href ? <NamedSigningService href={href} /> : <>{none ?? t`None`}</>;

const NamedSigningService = ({ href }: { href: string }) => {
  const choices = useSigningServiceChoices();
  const beyond = useServiceBeyondChoices(href);

  if (choices.isPending || beyond.isLooking) {
    return <Skeleton width='40%' />;
  }

  const found =
    choices.data?.results.find((service) => service.pulp_href === href) ??
    beyond.service;

  return <>{found ? signingServiceLabel(found) : t`Set (name not readable)`}</>;
};
