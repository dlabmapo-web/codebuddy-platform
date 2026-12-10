'use client';

import { ArrowUpDown, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/studio/overlays';
import { useTranslation } from 'react-i18next';
import { useLayoutTranslation } from '@/i18n';

/**
 * Rename, move, delete — behind one dots trigger. Showing and hiding lives
 * on the row itself, as a toggle, because it is the setting authors change
 * most and it should not cost a menu.
 *
 * The menu names what it acts on in its own header, so a menu opened on a
 * lecture can never be mistaken for one opened on a problem inside it.
 */
export function RowMenu({
  kindLabel,
  label,
  onDelete,
  deleteLabel,
  onMove,
  onRename,
  renameLabel,
  extraItems,
  tone = 'default',
}: {
  /** "Lecture", "Problem" — shown above the actions. */
  kindLabel: string;
  label: string;
  onDelete?: () => void;
  deleteLabel?: string;
  /**
   * Absent when the row has no sibling to move among. A list offering one
   * destination — the place the item already occupies — is noise.
   */
  onMove?: () => void;
  onRename: () => void;
  renameLabel?: string;
  extraItems?: Array<{ label: string; onSelect: () => void }>;
  /** `strong` marks the group-level menu so it reads apart from child rows. */
  tone?: 'default' | 'strong';
}) {
  const { t } = useTranslation('content');

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={t('row.menu_aria', { kind: kindLabel, title: label })}
          className={`grid size-8 shrink-0 place-items-center rounded-md transition-colors data-[state=open]:bg-canvas data-[state=open]:text-ink ${
            tone === 'strong'
              ? 'text-ink hover:bg-canvas'
              : 'text-sub hover:bg-canvas hover:text-ink'
          }`}
          type="button"
        >
          <MoreHorizontal className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[13rem] text-[14.5px]">
        {/* Names the target, so the wrong menu is obvious before you click. */}
        <DropdownMenuLabel className="truncate text-[12.5px]">
          {kindLabel} · {label}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onRename}>
          <Pencil className="text-sub" />
          {renameLabel ?? t('row.rename')}
        </DropdownMenuItem>
        {extraItems?.map((item) => (
          <DropdownMenuItem key={item.label} onSelect={item.onSelect}>
            {item.label}
          </DropdownMenuItem>
        ))}
        {onMove ? (
          <DropdownMenuItem onSelect={onMove}>
            <ArrowUpDown className="text-sub" />
            {t('row.move')}
          </DropdownMenuItem>
        ) : null}
        {onDelete ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-danger focus:bg-danger/10 focus:text-danger"
              onSelect={onDelete}
            >
              <Trash2 />
              {deleteLabel ?? t('row.delete')}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
