"use client";

import { flexRender, getCoreRowModel, getSortedRowModel, useReactTable, type ColumnDef, type SortingState, type VisibilityState } from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useRef, useState, type ReactNode } from "react";
import { Checkbox } from "@/components/ui/controls";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/store/ui-store";

interface DataTableProps<T> {
  data: T[];
  columns: ColumnDef<T, unknown>[];
  getRowId: (row: T) => string;
  selected?: Set<string>;
  onSelectedChange?: (ids: Set<string>) => void;
  onRowClick?: (row: T) => void;
  empty?: ReactNode;
}

export function DataTable<T>({ data, columns, getRowId, selected, onSelectedChange, onRowClick, empty }: DataTableProps<T>) {
  const density = useUiStore((state) => state.density);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [visibility, setVisibility] = useState<VisibilityState>({});
  const parentRef = useRef<HTMLDivElement>(null);
  const selectionColumn: ColumnDef<T, unknown> = {
    id: "select",
    header: () => null,
    cell: ({ row }) => {
      const id = getRowId(row.original);
      const checked = selected?.has(id) ?? false;
      return (
        <Checkbox
          checked={checked}
          aria-label={`Select ${id}`}
          onCheckedChange={(value) => {
            if (!onSelectedChange || !selected) return;
            const next = new Set(selected);
            if (value) next.add(id);
            else next.delete(id);
            onSelectedChange(next);
          }}
          onClick={(event) => event.stopPropagation()}
        />
      );
    },
    size: 36,
  };
  const table = useReactTable({
    data,
    columns: onSelectedChange ? [selectionColumn, ...columns] : columns,
    state: { sorting, columnVisibility: visibility },
    onSortingChange: setSorting,
    onColumnVisibilityChange: setVisibility,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getRowId: (row) => getRowId(row),
  });
  const rows = table.getRowModel().rows;
  const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => parentRef.current, estimateSize: () => (density === "compact" ? 44 : 56), overscan: 10 });
  const virtualRows = virtualizer.getVirtualItems();
  const paddingTop = virtualRows[0]?.start ?? 0;
  const paddingBottom = virtualizer.getTotalSize() - (virtualRows.at(-1)?.end ?? 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-2 flex justify-end">
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="outline" size="sm">Columns</Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {table.getAllLeafColumns().filter((column) => column.id !== "select").map((column) => (
              <DropdownMenuCheckboxItem key={column.id} checked={column.getIsVisible()} onCheckedChange={(value) => column.toggleVisibility(Boolean(value))}>
                {column.id}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div ref={parentRef} className="min-h-[480px] flex-1 overflow-auto rounded-lg border">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-card">
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id}>
                {group.headers.map((header) => (
                  <th key={header.id} className="border-b px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {header.isPlaceholder ? null : (
                      <button type="button" className={cn(header.column.getCanSort() && "cursor-pointer")} onClick={header.column.getToggleSortingHandler()}>
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {{ asc: " ↑", desc: " ↓" }[header.column.getIsSorted() as string] ?? null}
                      </button>
                    )}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {paddingTop > 0 ? <tr><td style={{ height: paddingTop }} /></tr> : null}
            {virtualRows.map((virtual) => {
              const row = rows[virtual.index];
              if (!row) return null;
              return (
                <tr key={row.id} data-index={virtual.index} className="cursor-pointer border-b border-border/70 hover:bg-muted/50" onClick={() => onRowClick?.(row.original)}>
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className="px-3 py-2 align-middle">{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>
                  ))}
                </tr>
              );
            })}
            {paddingBottom > 0 ? <tr><td style={{ height: paddingBottom }} /></tr> : null}
          </tbody>
        </table>
        {rows.length === 0 ? empty : null}
      </div>
    </div>
  );
}
