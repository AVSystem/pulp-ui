import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { ClipboardCopyButton } from 'src/components';
import { copyText } from 'src/utilities/clipboard';

export const PulpCopyButton = ({
  text,
  textId,
}: {
  text?: string;
  textId?: string;
}) => {
  const [copied, setCopied] = useState(false);

  return (
    <ClipboardCopyButton
      onClick={() => {
        void copyText(text).then(setCopied);
      }}
      variant='plain'
      aria-label={t`Copy to clipboard`}
      id='pulp-copy-button'
      exitDelay={copied ? 1500 : 600}
      maxWidth='110px'
      onTooltipHidden={() => setCopied(false)}
      textId={textId}
    >
      {copied ? t`Successfully copied to clipboard` : t`Copy to clipboard`}
    </ClipboardCopyButton>
  );
};
