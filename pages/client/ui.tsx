/**
 * The kit as Pages uses it, over and over: a menu from a list of items, a
 * question asked before something is done, a choice of one, a person's face,
 * a field kept when it is left, and a person picked by searching. Each is the
 * kit's own component, put together once here.
 */
import * as React from "react";
import { useSignal } from "@sluurp/react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { avatarFor, initials, t, type Person } from "@sluurp-plugins/blocks/client/host.tsx";
import { noPicture } from "./state.ts";

export type MenuItem =
  | { separator: true }
  | { heading: true; label: React.ReactNode }
  | { label: React.ReactNode; onSelect: () => void; checked?: boolean; destructive?: boolean; icon?: React.ReactNode };

/** A menu from a list of items: what each says, does, and whether it is ticked. */
export function Menu({ trigger, items, align = "start", side, className }: { trigger: React.ReactElement; items: MenuItem[]; align?: "start" | "center" | "end"; side?: "top" | "right" | "bottom" | "left"; className?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align={align} side={side} className={className}>
        {/* One group round them: a heading is a group's label, and Base UI has none outside one. */}
        <DropdownMenuGroup>
        {items.map((item, i) => {
          if ("separator" in item) return <DropdownMenuSeparator key={i} />;
          if ("heading" in item) return <DropdownMenuLabel key={i}>{item.label}</DropdownMenuLabel>;
          if (item.checked !== undefined) {
            return <DropdownMenuCheckboxItem key={i} checked={item.checked} onCheckedChange={() => item.onSelect()}>{item.label}</DropdownMenuCheckboxItem>;
          }
          return (
            <DropdownMenuItem key={i} variant={item.destructive ? "destructive" : "default"} onClick={item.onSelect}>
              {item.icon}
              {item.label}
            </DropdownMenuItem>
          );
        })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A question asked before something is done that cannot be taken back. */
export function Confirm({ open, onOpenChange, title, description, action, destructive, onAction }: { open: boolean; onOpenChange: (open: boolean) => void; title: React.ReactNode; description: React.ReactNode; action: React.ReactNode; destructive?: boolean; onAction: () => void }) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("pages.cancel")}</AlertDialogCancel>
          <AlertDialogAction variant={destructive ? "destructive" : "default"} onClick={onAction}>{action}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** A choice of one, from its options' values and labels. */
export function Choice({ id, value, options, onChange, placeholder, className, "aria-label": ariaLabel }: { id?: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; placeholder?: string; className?: string; "aria-label"?: string }) {
  return (
    <Select value={value || null} onValueChange={(v) => onChange(String(v ?? ""))} items={options}>
      <SelectTrigger id={id} className={className ?? "w-full"} aria-label={ariaLabel}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent><SelectGroup>
        {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectGroup></SelectContent>
    </Select>
  );
}

/** Somebody's face: their picture, or two letters of their name. */
export function Face({ person, className }: { person: Person | null | undefined; className?: string }) {
  const src = avatarFor(person);
  const [picture] = useSignal(typeof src === "function" ? src : noPicture);
  const url = typeof src === "function" ? picture : src;
  return (
    <Avatar className={className}>
      {url && <AvatarImage src={url} alt="" />}
      <AvatarFallback>{initials(person) || "?"}</AvatarFallback>
    </Avatar>
  );
}

/**
 * A field kept when it is left or Enter is pressed — not at every letter:
 * a cell's value is saved once it is written.
 */
export function CommitInput({ value, onCommit, ...rest }: { value: string; onCommit: (value: string) => void } & Omit<React.ComponentProps<typeof Input>, "value" | "defaultValue" | "onChange">) {
  return (
    <Input
      key={value}
      defaultValue={value}
      {...rest}
      onBlur={(e) => {
        if (e.currentTarget.value !== value) onCommit(e.currentTarget.value);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        rest.onKeyDown?.(e);
      }}
    />
  );
}

/**
 * A person picked by searching: what is typed asked of `find`, the matches
 * listed to choose from. `labelOf` says who is chosen now.
 */
export function PersonPicker({ value, labelOf, find, onChange, placeholder = "—", searchPlaceholder, className }: { value: string; labelOf: (id: string) => string; find: (term: string) => Promise<{ value: string; label: string }[]>; onChange: (id: string) => void; placeholder?: string; searchPlaceholder?: string; className?: string }) {
  const [open, setOpen] = React.useState(false);
  const [term, setTerm] = React.useState("");
  const [found, setFound] = React.useState<{ value: string; label: string }[]>([]);
  React.useEffect(() => {
    if (!open) return;
    let current = true;
    const wait = setTimeout(() => void find(term).then((list) => current && setFound(list)).catch(() => {}), 150);
    return () => {
      current = false;
      clearTimeout(wait);
    };
  }, [open, term]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<button type="button" className={className ?? "flex h-7 w-full min-w-0 items-center rounded-md px-2 text-left text-sm hover:bg-accent/60"} />}>
        <span className={`truncate ${value ? "" : "text-muted-foreground/60"}`}>{value ? labelOf(value) : placeholder}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command shouldFilter={false}>
          <CommandInput value={term} onValueChange={setTerm} placeholder={searchPlaceholder} />
          <CommandList>
            <CommandEmpty>{t("blocks.none")}</CommandEmpty>
            {value && (
              <CommandItem value="" onSelect={() => { onChange(""); setOpen(false); }}>
                <span className="text-muted-foreground">{t("pages.clear")}</span>
              </CommandItem>
            )}
            {found.map((o) => (
              <CommandItem key={o.value} value={o.value} onSelect={() => { onChange(o.value); setOpen(false); }}>{o.label}</CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Nothing to show, said as a sentence in the space the list would fill. */
export { Empty } from "@sluurp-plugins/blocks/client/host.tsx";
