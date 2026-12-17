"use client";

import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import {
  isSiteLocale,
  localeCodes,
  localeNames,
  siteLocales,
  type SiteLocale,
} from "@cove/i18n/settings";

import { setBrowserLocale } from "@/i18n/client/set-locale";
import { cn } from "@/lib/utils";
import { LocaleFlag } from "./locale-flag";

/** The Studio picker with the two public site languages and a dark hero variant. */
export function LanguageControl({
  current,
  label,
  onDeep = false,
}: {
  current: SiteLocale;
  label: string;
  onDeep?: boolean;
}) {
  return (
    <DropdownMenuPrimitive.Root>
      <DropdownMenuPrimitive.Trigger
        aria-label={label}
        title={label}
        className={cn(
          "inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 transition-colors motion-reduce:transition-none",
          onDeep
            ? "text-white/90 hover:bg-white/10 hover:text-white data-[state=open]:bg-white/10 data-[state=open]:text-white focus-visible:outline-white!"
            : "text-sub hover:bg-mist hover:text-ink data-[state=open]:bg-mist data-[state=open]:text-ink",
        )}
      >
        <LocaleFlag locale={current} />
        <span className="min-w-[1.75rem] text-center text-[12px] font-bold tracking-[0.06em]">
          {localeCodes[current]}
        </span>
      </DropdownMenuPrimitive.Trigger>

      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          align="end"
          sideOffset={4}
          collisionPadding={8}
          className="cove-pop z-50 min-w-[8.5rem] overflow-hidden rounded-[10px]! border border-line bg-paper p-1.5 shadow-lg outline-none! motion-reduce:animate-none!"
        >
          <DropdownMenuPrimitive.RadioGroup
            value={current}
            onValueChange={(value) => {
              if (value !== current && isSiteLocale(value)) setBrowserLocale(value);
            }}
          >
            {siteLocales.map((locale) => (
              <DropdownMenuPrimitive.RadioItem
                key={locale}
                value={locale}
                className="flex cursor-pointer select-none items-center gap-2 rounded-md px-2.5 py-1.5 text-[14px] font-medium text-sub transition-colors focus-visible:-outline-offset-2! data-[highlighted]:bg-mist data-[highlighted]:text-ink data-[state=checked]:font-semibold data-[state=checked]:text-ink motion-reduce:transition-none"
              >
                <LocaleFlag locale={locale} />
                <span lang={locale}>{localeNames[locale]}</span>
              </DropdownMenuPrimitive.RadioItem>
            ))}
          </DropdownMenuPrimitive.RadioGroup>
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  );
}
