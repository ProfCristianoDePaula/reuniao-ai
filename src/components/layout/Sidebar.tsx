import React from 'react';
import {
  Calendar,
  CheckSquare,
  History,
  LayoutDashboard,
  Menu,
  MessageSquare,
  Plus,
  Settings,
  X,
} from 'lucide-react';
import { NavSection } from '../../models/entities';

export interface NavItemDefinition {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const NAV_ITEMS: NavItemDefinition[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'new-meeting', label: 'Nova reunião', icon: Plus },
  { id: 'history', label: 'Histórico', icon: History },
  { id: 'action-plan', label: 'Plano de ação', icon: CheckSquare },
  { id: 'agenda', label: 'Agenda', icon: Calendar },
  { id: 'ai-chat', label: 'Chat com IA', icon: MessageSquare },
  { id: 'settings', label: 'Configurações', icon: Settings },
];

interface SidebarProps {
  active: NavSection;
  onSelect: (section: NavSection) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  counts: {
    meetings: number;
    openActions: number;
    upcomingEvents: number;
  };
}

export function Sidebar({
  active,
  onSelect,
  mobileOpen,
  onCloseMobile,
  counts,
}: SidebarProps) {
  const handleSelect = (id: NavSection) => {
    onSelect(id);
    onCloseMobile();
  };

  const getCount = (id: NavSection): number | null => {
    if (id === 'history' && counts.meetings > 0) return counts.meetings;
    if (id === 'action-plan' && counts.openActions > 0) return counts.openActions;
    if (id === 'agenda' && counts.upcomingEvents > 0) return counts.upcomingEvents;
    return null;
  };

  const navContent = (
    <div className="flex h-full flex-col bg-sidebar border-r border-line">
      <div className="h-14 px-5 flex items-center justify-between border-b border-line shrink-0">
        <button
          type="button"
          onClick={() => handleSelect('dashboard')}
          className="text-left text-base font-bold tracking-tight text-ink whitespace-nowrap shrink-0 cursor-pointer"
        >
          Meeting <span className="text-accent-text">AI</span>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Fechar menu lateral"
          className="lg:hidden p-1.5 rounded-md text-ink-secondary hover:text-ink hover:bg-surface-hover cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav aria-label="Menu principal" className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          const count = getCount(item.id);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-md text-sm font-medium whitespace-nowrap cursor-pointer ${
                isActive
                  ? 'bg-accent-soft text-accent-text'
                  : 'text-ink-secondary hover:text-ink hover:bg-surface-hover'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {count !== null && (
                <span className="text-xs font-mono tabular-nums text-ink-muted shrink-0">
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="px-5 py-4 border-t border-line text-xs text-ink-muted leading-relaxed">
        <p className="font-medium text-ink-secondary">Assistente de Reuniões</p>
        <p className="mt-0.5">Persistência local IndexedDB · Sem áudio bruto no navegador</p>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop fixed sidebar */}
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen">
        {navContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/65"
            aria-hidden="true"
            onClick={onCloseMobile}
          />
          <aside className="relative z-50 w-68 max-w-[85vw] h-full">{navContent}</aside>
        </div>
      )}
    </>
  );
}

interface TopBarProps {
  sectionLabel: string;
  onOpenMobile: () => void;
  onNewMeeting: () => void;
  showPrimaryAction: boolean;
}

export function TopBar({
  sectionLabel,
  onOpenMobile,
  onNewMeeting,
  showPrimaryAction,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 h-14 bg-canvas/95 backdrop-blur-xs border-b border-line px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobile}
          aria-label="Abrir menu lateral"
          className="lg:hidden p-2 -ml-2 rounded-md text-ink-secondary hover:text-ink hover:bg-surface-hover cursor-pointer"
        >
          <Menu className="w-5 h-5" />
        </button>
        <nav aria-label="Localização" className="flex items-center gap-2 text-sm min-w-0">
          <span className="text-ink-muted whitespace-nowrap hidden sm:inline">Meeting AI</span>
          <span className="text-ink-muted hidden sm:inline" aria-hidden="true">
            /
          </span>
          <span className="font-medium text-ink truncate">{sectionLabel}</span>
        </nav>
      </div>

      {showPrimaryAction && (
        <button
          type="button"
          onClick={onNewMeeting}
          className="px-3.5 py-2 rounded-md bg-accent hover:bg-accent-hover text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Nova reunião
        </button>
      )}
    </header>
  );
}
