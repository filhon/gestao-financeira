"use client";

import * as React from "react";
import * as SheetPrimitive from "@radix-ui/react-dialog";
import { XIcon } from "lucide-react";

import { useMediaQuery } from "@/hooks/useMediaQuery";
import { cn } from "@/lib/utils";

/**
 * gaveta: por cima da tela, escurece (filtros no celular). painel: ao lado de uma lista que segue
 * viva, sem escurecer; só o X, o Esc e o Voltar fecham. criar: diálogo no centro.
 */
type Formato = "gaveta" | "painel" | "criar";
const FormatoContext = React.createContext<Formato>("gaveta");

function Sheet({
  formato = "gaveta",
  modal,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Root> & { formato?: Formato }) {
  // No celular o painel cobre tudo, e o que está atrás sai do teclado. Não muda com ele aberto:
  // o Radix o montaria de novo, e o que foi escrito sumiria.
  const cobre = useMediaQuery("(max-width: 47.99rem)");
  const [cobria, setCobria] = React.useState(cobre);
  if (!props.open && cobria !== cobre) setCobria(cobre);
  return (
    <FormatoContext.Provider value={formato}>
      <SheetPrimitive.Root
        data-slot="sheet"
        modal={formato === "painel" ? cobria : modal}
        {...props}
      />
    </FormatoContext.Provider>
  );
}

function SheetTrigger({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Trigger>) {
  return <SheetPrimitive.Trigger data-slot="sheet-trigger" {...props} />;
}

function SheetClose({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Close>) {
  return <SheetPrimitive.Close data-slot="sheet-close" {...props} />;
}

function SheetPortal({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Portal>) {
  return <SheetPrimitive.Portal data-slot="sheet-portal" {...props} />;
}

function SheetOverlay({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Overlay>) {
  return (
    <SheetPrimitive.Overlay
      data-slot="sheet-overlay"
      className={cn(
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50",
        className,
      )}
      {...props}
    />
  );
}

function SheetContent({
  className,
  children,
  side = "right",
  overlayClassName,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: "top" | "right" | "bottom" | "left";
  overlayClassName?: string;
}) {
  const formato = React.useContext(FormatoContext);
  const origem = React.useRef<HTMLElement | null>(null);
  if (formato !== "gaveta") {
    const painel = formato === "painel";
    return (
      <SheetPortal>
        {!painel && <SheetOverlay />}
        <SheetPrimitive.Content
          data-slot="sheet-content"
          data-painel={painel || undefined}
          onOpenAutoFocus={(e) => {
            if (!painel) return;
            origem.current = document.activeElement as HTMLElement | null;
            // O foco vai para o painel, e não para o primeiro campo: abre-se para ver.
            e.preventDefault();
            (e.currentTarget as HTMLElement).focus();
          }}
          onInteractOutside={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => {
            if (!painel) return;
            e.preventDefault();
            if (document.activeElement === document.body)
              origem.current?.focus();
          }}
          {...props}
          className={cn(
            className,
            "fixed inset-0 flex max-w-none flex-col gap-0 bg-popover outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-150 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-100",
            painel
              ? "z-50 data-[state=open]:slide-in-from-right-8 md:top-14 md:left-auto md:z-30 md:w-lg md:rounded-tl-card md:border-t md:border-l md:shadow-dialog sm:max-w-none lg:max-w-none ao-lado:shadow-none"
              : "z-50 overflow-hidden shadow-dialog data-[state=open]:zoom-in-98 sm:inset-x-0 sm:top-[5dvh] sm:bottom-auto sm:mx-auto sm:max-h-[90dvh] sm:w-[calc(100%-2rem)] sm:rounded-card sm:border",
          )}
        >
          {children}
          <SheetPrimitive.Close
            data-fechar
            className="absolute top-2 right-2 z-20 flex size-11 cursor-pointer items-center justify-center rounded-control text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none active:bg-muted active:duration-0 md:top-3 md:right-3 md:size-8"
          >
            <XIcon className="size-4" />
            <span className="sr-only">Fechar</span>
          </SheetPrimitive.Close>
        </SheetPrimitive.Content>
      </SheetPortal>
    );
  }
  return (
    <SheetPortal>
      <SheetOverlay className={overlayClassName} />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        className={cn(
          "bg-background v2:bg-popover data-[state=open]:animate-in data-[state=closed]:animate-out fixed z-50 flex flex-col gap-4 shadow-dialog transition ease-out data-[state=closed]:duration-100 data-[state=open]:duration-150",
          side === "right" &&
            "data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right inset-y-0 right-0 h-full w-3/4 border-l sm:max-w-sm",
          side === "left" &&
            "data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left inset-y-0 left-0 h-full w-3/4 border-r sm:max-w-sm",
          side === "top" &&
            "data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top inset-x-0 top-0 h-auto border-b",
          side === "bottom" &&
            "data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom inset-x-0 bottom-0 h-auto border-t",
          className,
        )}
        {...props}
      >
        {children}
        <SheetPrimitive.Close className="ring-offset-background focus:ring-ring data-[state=open]:bg-secondary absolute top-4 right-4 rounded-xs opacity-70 transition-opacity hover:opacity-100 active:opacity-40 active:duration-0 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none">
          <XIcon className="size-4" />
          <span className="sr-only">Fechar</span>
        </SheetPrimitive.Close>
      </SheetPrimitive.Content>
    </SheetPortal>
  );
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-1.5 p-4", className)}
      {...props}
    />
  );
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  );
}

function SheetTitle({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Title>) {
  return (
    <SheetPrimitive.Title
      data-slot="sheet-title"
      className={cn("text-foreground font-semibold", className)}
      {...props}
    />
  );
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Description>) {
  return (
    <SheetPrimitive.Description
      data-slot="sheet-description"
      className={cn("text-muted-foreground text-sm", className)}
      {...props}
    />
  );
}

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
};
