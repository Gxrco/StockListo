import { SlidingIndicator } from "@/components/ui/SlidingIndicator";
import { preloadRoute } from "@/lib/lazyPage";
import { ModalTitle, ModalDescription } from "@/components/ui/Modal";
import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Link, useLocation } from "react-router-dom";
import {
  LayoutDashboard, Package, ArrowDownToLine, ArrowUpFromLine,
  ClipboardCheck, FileText, BookOpen, Bell, BarChart3, Users, Settings, LogOut, ShieldCheck, Menu, X
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/authStore";
import { useAlertStore } from "@/stores/alertStore";

type NavItem = {
  href: string;
  icon: React.ElementType;
  label: string;
  badge?: boolean;
  roles?: string[];
};

/** Grouped by what the user comes to do. A group with nothing for the role is not shown. */
const NAV_SECTIONS: Array<{ id: string; label?: string; items: NavItem[] }> = [
  { id: "inicio", items: [{ href: "/", icon: LayoutDashboard, label: "Dashboard" }] },
  {
    id: "operaciones", label: "Operaciones",
    items: [
      { href: "/ingreso", icon: ArrowDownToLine, label: "Ingreso", roles: ["ADMIN", "OPERATOR"] },
      { href: "/despacho", icon: ArrowUpFromLine, label: "Despacho", roles: ["ADMIN", "OPERATOR"] },
      { href: "/despachos", icon: FileText, label: "Notas de despacho", roles: ["ADMIN", "OPERATOR"] },
    ],
  },
  {
    id: "seguimiento", label: "Seguimiento",
    items: [
      { href: "/solicitudes", icon: ClipboardCheck, label: "Solicitudes", roles: ["ADMIN", "OPERATOR"] },
      { href: "/alertas", icon: Bell, label: "Alertas", badge: true, roles: ["ADMIN"] },
    ],
  },
  {
    id: "consultas", label: "Consultas",
    items: [
      { href: "/inventario", icon: Package, label: "Inventario" },
      { href: "/kardex", icon: BookOpen, label: "Kardex" },
      { href: "/reportes", icon: BarChart3, label: "Reportes", roles: ["ADMIN"] },
    ],
  },
  {
    id: "administracion", label: "Administración",
    items: [
      { href: "/usuarios", icon: Users, label: "Usuarios", roles: ["ADMIN"] },
      { href: "/configuracion", icon: Settings, label: "Configuración", roles: ["ADMIN"] },
    ],
  },
];

export function Sidebar() {
  const { pathname, key } = useLocation();
  const { user, logout } = useAuthStore();
  const { unreadCount } = useAlertStore();

  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [key]);
  useEffect(() => {
    const media = window.matchMedia?.("(min-width: 64rem)");
    const closeOnDesktop = () => { if (media?.matches) setOpen(false); };
    media?.addEventListener("change", closeOnDesktop);
    return () => media?.removeEventListener("change", closeOnDesktop);
  }, []);
  const navigation = (
    <aside className="sticky top-0 flex flex-col w-full lg:w-60 h-screen supports-[height:100dvh]:h-dvh shrink-0 bg-[hsl(var(--panel))] border-r border-[hsl(var(--border))] py-5">
      {/* Logo */}
      <div className="px-6 mb-7 flex shrink-0 items-center gap-2">
        <div className="grid h-8 w-8 place-items-center rounded-[0.65rem] bg-[hsl(var(--primary))] text-white">
          <ShieldCheck size={17} />
        </div>
        <span className="text-lg font-semibold tracking-[-0.01em] text-[hsl(var(--primary))]">StockListo</span>
      </div>

      {/* Navigation */}
      <nav aria-label="Navegación principal" className="sidebar-nav relative flex-1 min-h-0 overflow-y-auto space-y-4">
        {NAV_SECTIONS.map((section) => ({ ...section,
          items: section.items.filter((item) => !item.roles || (user && item.roles.includes(user.rol))),
        })).filter((section) => section.items.length > 0).map((section) => (
          <div key={section.id} className="px-3">
            {section.label && <p id={`nav-${section.id}`} className="mb-1 px-3 text-xs font-medium text-gray-500">{section.label}</p>}
            <ul aria-labelledby={section.label && `nav-${section.id}`} className="space-y-0.5">
              {section.items.map((item) => {
                if (item.roles && (!user || !item.roles.includes(user.rol))) return null;
                const active = pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`));
                return (
                  <li key={item.href}>
                    <Link
                      to={item.href}
                      onPointerEnter={() => void preloadRoute(item.href)}
                      onFocus={() => void preloadRoute(item.href)}
                      onClick={() => setOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "pointer-coarse:min-h-11 flex items-center gap-3 px-3 py-2 rounded-btn text-sm transition-[color,background-color,scale] active:scale-[0.98] motion-reduce:active:scale-100 relative z-10 border border-transparent",
                        active
                          ? "font-semibold text-[hsl(var(--primary))]"
                          : "text-gray-600 hover:bg-white/70 hover:text-gray-900",
                      )}
                    >
                      <item.icon size={16} />
                      <span>{item.label}</span>
                      {item.badge && unreadCount > 0 && (
                        <span className="ml-auto text-[10px] font-bold bg-[hsl(var(--error))] text-white rounded-full px-1.5 py-0.5 leading-none">
                          {unreadCount}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        <SlidingIndicator value={pathname} selector='[aria-current="page"]' className="rounded-btn bg-white border border-[hsl(var(--border))] shadow-[0_6px_18px_rgba(15,23,42,0.07)]" />
      </nav>

      {/* User + Logout */}
      {user && (
        <div className="shrink-0 border-t border-[hsl(var(--border))] pt-4 mx-3 px-2">
          <div className="rounded-card bg-white border border-[hsl(var(--border))] p-3 shadow-[0_8px_24px_rgba(15,23,42,0.05)]">
          <p className="text-xs font-semibold text-gray-800 truncate">{user.nombre}</p>
          <p className="text-[11px] text-gray-400 truncate">{user.email}</p>
          <button
            onClick={logout}
            className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 mt-3 flex items-center gap-2 text-xs text-gray-500 hover:text-red-600 transition-colors"
          >
            <LogOut size={13} />
            Cerrar sesión
          </button>
          </div>
        </div>
      )}
    </aside>
  );
  return <>
    <div className="hidden lg:flex">{navigation}</div>
    <header className="lg:hidden flex items-center justify-between border-b bg-[hsl(var(--panel))] p-4">
      <span className="font-semibold text-[hsl(var(--primary))]">StockListo</span>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger asChild><button aria-label="Abrir menú" type="button" className="rounded-btn p-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11"><Menu size={22} /></button></Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="data-[state=closed]:pointer-events-none fixed inset-0 z-40 bg-black/40 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 motion-reduce:animate-none" />
          <Dialog.Content {...(!open ? { inert: "" } : {})} className="data-[state=closed]:pointer-events-none ease-screen-modal data-[state=open]:duration-[280ms] data-[state=closed]:duration-200 fixed inset-y-0 left-0 z-50 w-full max-w-none overflow-y-auto bg-[hsl(var(--panel))] data-[state=open]:animate-in data-[state=open]:slide-in-from-left data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left motion-reduce:animate-none">
            <ModalTitle className="sr-only">Menú principal</ModalTitle>
            <ModalDescription className="sr-only">Navega por las secciones de StockListo.</ModalDescription>
            <Dialog.Close asChild><button aria-label="Cerrar menú" type="button" className="pointer-coarse:min-h-11 pointer-coarse:min-w-11 absolute right-2 top-2 z-10 rounded-btn p-2 bg-white"><X size={18} /></button></Dialog.Close>
            {navigation}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </header>
  </>;
}
