import { t } from '@lingui/core/macro';
import {
  Button,
  Drawer,
  DrawerContent,
  DrawerContentBody,
  DrawerPanelContent,
} from '@patternfly/react-core';
import {
  type ComponentType,
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import type { ContentDetailProps } from '../descriptor';

// The side panel of a content list: the view of one unit that the type declares
// opens beside the table when the name of a unit is chosen. Which unit is open
// is the `unit` parameter of the list's address, so the panel survives a reload
// and a shared link, and the back button closes it.

// The query parameter that holds the address of the open unit.
export const UNIT_PARAMETER = 'unit';

// The open unit an address names, or none.
export function unitOfAddress(search: string): string | null {
  return new URLSearchParams(search).get(UNIT_PARAMETER) || null;
}

// The address with the open unit set, replaced or removed; every other
// parameter is kept as it is.
export function withUnit(search: string, unit: string | null): string {
  const address = new URLSearchParams(search);
  if (unit === null) {
    address.delete(UNIT_PARAMETER);
  } else {
    address.set(UNIT_PARAMETER, unit);
  }

  return address.size > 0 ? `?${address.toString()}` : '';
}

// What the cells of a list's rows need of the panel: which unit is open and how
// to open one.
interface UnitOpener {
  open: string | null;
  openUnit: (href: string) => void;
}

const UnitOpenerContext = createContext<UnitOpener | null>(null);

// The attribute that marks the button of a unit's row, for returning the focus
// to it.
const UNIT_ATTRIBUTE = 'data-unit-href';

// The cell content of a unit's name: a button that opens the unit's panel when
// the list has one, the content as it is when it has none.
export function UnitName({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  const opener = useContext(UnitOpenerContext);
  if (!opener) {
    return <>{children}</>;
  }

  return (
    <Button
      variant='link'
      isInline
      aria-expanded={opener.open === href}
      {...{ [UNIT_ATTRIBUTE]: href }}
      onClick={() => opener.openUnit(href)}
    >
      {children}
    </Button>
  );
}

// The row button of a unit, wherever the list has drawn it within `scope`.
function rowButtonOf(scope: ParentNode, href: string): HTMLElement | null {
  return (
    Array.from(scope.querySelectorAll<HTMLElement>(`[${UNIT_ATTRIBUTE}]`)).find(
      (button) => button.getAttribute(UNIT_ATTRIBUTE) === href,
    ) ?? null
  );
}

interface Props {
  // The unit's view, as the type declares it.
  detail: ComponentType<ContentDetailProps>;
  // The open unit, as the address holds it.
  unit: string | null;
  // Writes the open unit to the address, none to close the panel.
  onUnitChange: (unit: string | null) => void;
  // What the list is cut to and the host the list is shown in.
  view: Omit<ContentDetailProps, 'href' | 'close'>;
  // The list the panel sits beside.
  children: ReactNode;
}

// A list with the panel of its open unit beside it. The table is never drawn
// again when the panel opens or closes. The panel takes the focus when the user
// opens it and gives it back to the unit's row when it closes.
export function ContentDetailDrawer({
  detail: Detail,
  unit,
  onUnitChange,
  view,
  children,
}: Props) {
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const shown = useRef<string | null>(null);
  const userOpened = useRef(false);

  const openUnit = useCallback(
    (href: string) => {
      if (href !== shown.current) {
        userOpened.current = true;
      }
      onUnitChange(href);
    },
    [onUnitChange],
  );
  const close = useCallback(() => onUnitChange(null), [onUnitChange]);
  const opener = useMemo(() => ({ open: unit, openUnit }), [unit, openUnit]);

  useEffect(() => {
    const before = shown.current;
    shown.current = unit;

    if (unit !== null && unit !== before && userOpened.current) {
      panel.current?.focus();
    } else if (unit === null && before !== null) {
      if (root.current) {
        rowButtonOf(root.current, before)?.focus();
      }
    }
    userOpened.current = false;
  }, [unit]);

  return (
    <UnitOpenerContext.Provider value={opener}>
      <div ref={root}>
        <Drawer isExpanded={unit !== null} isInline>
          <DrawerContent
            panelContent={
              <DrawerPanelContent widths={{ default: 'width_50' }}>
                {unit !== null ? (
                  <div
                    ref={panel}
                    tabIndex={-1}
                    role='region'
                    aria-label={t`Details`}
                    data-cy='ContentDetail'
                  >
                    <Detail key={unit} href={unit} close={close} {...view} />
                  </div>
                ) : null}
              </DrawerPanelContent>
            }
          >
            <DrawerContentBody hasPadding={false}>{children}</DrawerContentBody>
          </DrawerContent>
        </Drawer>
      </div>
    </UnitOpenerContext.Provider>
  );
}
