import { useSessionQuery } from 'src/query/use-session-query';
import { SigningServiceClient } from './client';
import type { SigningServiceListParams } from './model';

export const signingServiceKeys = {
  all: ['pulp', 'core', 'signing-service'] as const,
  list: (params: SigningServiceListParams) =>
    [...signingServiceKeys.all, 'list', params] as const,
  choices: ['pulp', 'core', 'signing-service', 'choices'] as const,
};

const SAME_LIST = ['sort', 'page_size', 'name'] as const;

// Whether two requests are pages of the same list: the same order, page size
// and filter.
function samePagesOfList(
  before: SigningServiceListParams,
  now: SigningServiceListParams,
): boolean {
  return SAME_LIST.every((key) => before[key] === now[key]);
}

// One page of the signing services. Every page, order and filter has a read of
// its own, so the answer to an earlier request is never the list of a later
// one, however late it arrives. While another page of the same list loads, the
// rows of the page before stay. A failure is the query's error; it is never an
// empty list.
export function useSigningServices(params: SigningServiceListParams) {
  return useSessionQuery({
    queryKey: signingServiceKeys.list(params),
    queryFn: ({ signal }) => SigningServiceClient.list(params, { signal }),
    staleTime: 30_000,
    placeholderData: (previous, previousQuery) => {
      const before = previousQuery?.queryKey[4] as
        SigningServiceListParams | undefined;

      return before && samePagesOfList(before, params) ? previous : undefined;
    },
  });
}

// The signing services to choose from, read once for every field and label that
// needs them. A failure is the query's error; it is never an empty list, so a
// choice cannot read a refused or failed read as "no services".
export function useSigningServiceChoices() {
  return useSessionQuery({
    queryKey: signingServiceKeys.choices,
    queryFn: ({ signal }) => SigningServiceClient.choices({ signal }),
    staleTime: 30_000,
  });
}

// The service of an address that the first page of the choices does not hold,
// read by its address. Nothing is read while the choices are loading, when they
// hold the service, or when they hold every service there is (a service that is
// not among them is then one the account cannot see). `service` is null when
// the account may not read it and undefined until it was read or when no read
// is made; `isLooking` is true while the read is on its way.
export function useServiceBeyondChoices(href: string | null | undefined) {
  const choices = useSigningServiceChoices();
  const page = choices.data;
  const cut = page !== undefined && page.count > page.results.length;
  const listed = page?.results.some((service) => service.pulp_href === href);
  const read = useSessionQuery({
    queryKey: [...signingServiceKeys.all, 'one', href] as const,
    queryFn: ({ signal }) =>
      SigningServiceClient.choiceOf(href as string, { signal }),
    enabled: Boolean(href) && cut && !listed,
    staleTime: 30_000,
    retry: false,
  });

  return { service: read.data, isLooking: read.isFetching };
}
