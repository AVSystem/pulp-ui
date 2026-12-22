import { t } from '@lingui/core/macro';
import { ClipboardCopy } from 'src/components';

// How many characters of a checksum the list shows: enough to tell two files
// apart at a glance. The copy button holds the whole value.
const SHOWN = 12;

// The SHA256 of a package file, cut to its start with a button that copies the
// whole of it.
export const Sha256Cell = ({ value }: { value: string | null | undefined }) =>
  value ? (
    <ClipboardCopy
      variant='inline-compact'
      isCode
      copyAriaLabel={t`Copy the SHA256 checksum`}
      onCopy={() => navigator.clipboard.writeText(value)}
    >
      {value.slice(0, SHOWN)}
    </ClipboardCopy>
  ) : (
    <>{t`None`}</>
  );
