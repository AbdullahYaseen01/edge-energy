"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { useUiStore } from "@/store/ui-store";
import type { SearchItem } from "@/types";

const ACTIONS = [
  { label: "Open the map", href: "/map" },
  { label: "Review outreach", href: "/outreach" },
  { label: "Investment criteria", href: "/criteria" },
  { label: "Valuation studio", href: "/valuation" },
];

export function CommandPalette() {
  const open = useUiStore((state) => state.paletteOpen);
  const setOpen = useUiStore((state) => state.setPaletteOpen);
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<SearchItem[]>([]);
  // Highlight the best result when results arrive; otherwise the highlight stays on an action such as "Open the map".
  const [selected, setSelected] = useState("");

  useEffect(() => {
    if (!open) return;
    // Abort the previous keystroke's request so a slow, older answer never replaces a newer one.
    const controller = new AbortController();
    const handle = window.setTimeout(() => {
      void fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then((response) => response.json())
        .then((data: SearchItem[]) => {
          setItems(data);
          setSelected(data[0]?.id ?? "");
        })
        .catch(() => {
          if (!controller.signal.aborted) setItems([]);
        });
    }, 200);
    return () => {
      window.clearTimeout(handle);
      controller.abort();
    };
  }, [open, query]);

  const groups = items.reduce<Record<string, SearchItem[]>>((acc, item) => {
    acc[item.group] = [...(acc[item.group] ?? []), item];
    return acc;
  }, {});

  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <Command shouldFilter={false} value={selected} onValueChange={setSelected}>
        <CommandInput placeholder="Owners, API numbers, leases, counties, operators" value={query} onValueChange={setQuery} />
        <CommandList>
          <CommandEmpty>No matches. Try an API number, lease, operator or county.</CommandEmpty>
          {Object.entries(groups).map(([group, entries]) => (
            <CommandGroup key={group} heading={group}>
              {entries.map((item) => (
                <CommandItem key={item.id} value={item.id} onSelect={() => { setOpen(false); router.push(item.href); }}>
                  <span className="min-w-0">
                    <span className="block truncate">{item.label}</span>
                    <span className="block truncate text-xs text-muted-foreground">{item.hint}</span>
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
          <CommandGroup heading="Actions">
            {ACTIONS.map((action) => (
              <CommandItem key={action.href} value={action.label} onSelect={() => { setOpen(false); router.push(action.href); }}>
                {action.label}
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
