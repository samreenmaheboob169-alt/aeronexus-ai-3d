import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  BarChart3,
  Box,
  Calculator,
  ChevronDown,
  Compass,
  Cpu,
  Database,
  FileText,
  LayoutDashboard,
  MapPin,
  Menu,
  Monitor,
  Play,
  Settings,
  Sliders,
  User,
  X,
} from 'lucide-react';
import type { DroneDesignRecord, PageId } from './types/aeronexus';
import { api } from './services/api';
import { useTelemetryStream } from './hooks/useTelemetryStream';
import { GraphicsProvider, useGraphicsQuality, type GraphicsQuality } from './context/GraphicsContext';
import { ResearchDashboardPage } from './dashboard/ResearchDashboardPage';
import { DroneDesignStudioPage } from './drone-design/DroneDesignStudioPage';
import { ComponentLibraryPage } from './components-library/ComponentLibraryPage';
import { EngineeringCalculatorPage } from './engineering/EngineeringCalculatorPage';
import { FlightDynamicsLabPage } from './flight-dynamics/FlightDynamicsLabPage';
import { DigitalTwinSimulatorPage } from './simulator/DigitalTwinSimulatorPage';
import { PIDControlLabPage } from './pid-lab/PIDControlLabPage';
import { AIFlightIntelligencePage } from './ai-intelligence/AIFlightIntelligencePage';
import { MissionPlannerPage } from './mission-planner/MissionPlannerPage';
import { LiveTelemetryPage } from './telemetry/LiveTelemetryPage';
import { ResearchAnalyticsPage } from './analytics/ResearchAnalyticsPage';
import { EngineeringReportsPage } from './reports/EngineeringReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { FlightControlEngineeringPage } from './control-lab/FlightControlEngineeringPage';

const PRIMARY_NAV: Array<{
  id: PageId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Research Dashboard', icon: LayoutDashboard },
  { id: 'design-studio', label: 'Design Studio', icon: Box },
  { id: 'simulator', label: 'Flight Simulator', icon: Play },
  { id: 'mission-planner', label: 'Mission Planner', icon: MapPin },
  { id: 'ai-intelligence', label: 'AI Intelligence', icon: Cpu },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
];

const LAB_NAV: Array<{
  id: PageId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'component-library', label: 'Component Library', icon: Database },
  { id: 'control-lab', label: 'Flight Control & EKF Lab', icon: Cpu },
  { id: 'calculator', label: 'Engineering Calculator', icon: Calculator },
  { id: 'flight-dynamics', label: 'Flight Dynamics Lab', icon: Compass },
  { id: 'pid-lab', label: 'PID Control Lab', icon: Sliders },
  { id: 'telemetry', label: 'Live Telemetry Stream', icon: Activity },
  { id: 'reports', label: 'Engineering PDF Reports', icon: FileText },
  { id: 'settings', label: 'Settings & Validation', icon: Settings },
];

function AeroNexusShell() {
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [activeDesignId, setActiveDesignId] = useState<number>(1);
  const [designs, setDesigns] = useState<DroneDesignRecord[]>([]);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [labsMenuOpen, setLabsMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const labsRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);

  const { quality, setQuality } = useGraphicsQuality();
  const telemetry = useTelemetryStream(160);

  useEffect(() => {
    api.listDrones().then(setDesigns).catch(() => {});
  }, [activeDesignId]);

  useEffect(() => {
    const onOutsideClick = (e: MouseEvent) => {
      if (labsRef.current && !labsRef.current.contains(e.target as Node)) {
        setLabsMenuOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutsideClick);
    return () => document.removeEventListener('mousedown', onOutsideClick);
  }, []);

  const handleSelectDesign = (id: number) => {
    setActiveDesignId(id);
    telemetry.sendCommand('set_design', { design_id: id });
  };

  const navigate = (page: PageId) => {
    setActivePage(page);
    setMobileNavOpen(false);
    setLabsMenuOpen(false);
    setProfileMenuOpen(false);
  };

  const isLabActive = LAB_NAV.some((item) => item.id === activePage);
  const activeDesignName =
    designs.find((d) => d.id === activeDesignId)?.name ?? 'AeroNexus X450';

  return (
    <div className="min-h-screen flex flex-col aero-grid-bg text-slate-100">
      {/* Premium Glass Aerospace Top Navigation Bar */}
      <header className="h-14 sticky top-0 z-40 aero-glass border-b px-4 lg:px-6 flex items-center justify-between gap-4">
        {/* Left: Brand Logo & Mobile Hamburger */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setMobileNavOpen((o) => !o)}
            className="xl:hidden p-1.5 text-slate-300 hover:text-white rounded-md border border-[#1C2E4A]"
            aria-label="Toggle navigation menu"
          >
            {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => navigate('dashboard')}
            className="flex items-center gap-2.5 group whitespace-nowrap shrink-0"
          >
            {/* Geometric Quadcopter Orbital Emblem */}
            <svg viewBox="0 0 32 32" className="w-7 h-7 shrink-0" aria-hidden="true">
              <rect
                x="1.5"
                y="1.5"
                width="29"
                height="29"
                rx="6"
                fill="#0A1326"
                stroke="#168BFF"
                strokeOpacity="0.65"
                strokeWidth="1.2"
              />
              <line x1="9" y1="9" x2="23" y2="23" stroke="#00E5FF" strokeWidth="1.8" />
              <line x1="23" y1="9" x2="9" y2="23" stroke="#00E5FF" strokeWidth="1.8" />
              <circle cx="9" cy="9" r="3" fill="none" stroke="#168BFF" strokeWidth="1.4" />
              <circle cx="23" cy="9" r="3" fill="none" stroke="#168BFF" strokeWidth="1.4" />
              <circle cx="9" cy="23" r="3" fill="none" stroke="#168BFF" strokeWidth="1.4" />
              <circle cx="23" cy="23" r="3" fill="none" stroke="#168BFF" strokeWidth="1.4" />
              <polygon points="16,12 19.5,16 16,20 12.5,16" fill="#00E5FF" />
            </svg>
            <div className="text-left leading-none">
              <span className="font-display font-bold text-sm tracking-wide text-white block">
                AERONEXUS <span className="text-[#00E5FF]">AI</span>
              </span>
              <span className="text-[9px] font-mono uppercase tracking-[0.18em] text-slate-400">
                UAV Research Platform
              </span>
            </div>
          </button>
        </div>

        {/* Center: Primary Aerospace Navigation */}
        <nav className="hidden xl:flex items-center gap-1 text-xs font-medium">
          {PRIMARY_NAV.map((item) => {
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`px-3 py-1.5 rounded-md transition-all whitespace-nowrap ${
                  active
                    ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
                    : 'text-slate-300 hover:text-white hover:bg-[#101C34]/70 border border-transparent'
                }`}
              >
                {item.label}
              </button>
            );
          })}

          {/* Engineering Labs Dropdown */}
          <div ref={labsRef} className="relative">
            <button
              type="button"
              onClick={() => setLabsMenuOpen((o) => !o)}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-md transition-all whitespace-nowrap ${
                isLabActive || labsMenuOpen
                  ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/40'
                  : 'text-slate-300 hover:text-white hover:bg-[#101C34]/70 border border-transparent'
              }`}
            >
              Engineering Labs
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            {labsMenuOpen && (
              <div className="absolute right-0 mt-2 w-56 rounded-lg bg-[#0B1325] border border-[#168BFF]/35 shadow-2xl p-1.5 space-y-0.5 z-50">
                {LAB_NAV.map((item) => {
                  const Icon = item.icon;
                  const active = activePage === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(item.id)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-xs transition-colors ${
                        active
                          ? 'bg-[#168BFF]/20 text-[#00E5FF]'
                          : 'text-slate-300 hover:text-white hover:bg-[#12203B]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </nav>

        {/* Right: Active UAV Selector & Researcher Profile / Graphics Control */}
        <div className="flex items-center gap-2.5 shrink-0">
          <select
            value={activeDesignId}
            onChange={(e) => handleSelectDesign(Number(e.target.value))}
            aria-label="Active UAV configuration"
            className="hidden sm:block max-w-[170px] bg-[#0B1325] border border-[#1C2E4A] rounded-md px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-[#00E5FF] truncate"
          >
            {designs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <div ref={profileRef} className="relative">
            <button
              type="button"
              onClick={() => setProfileMenuOpen((o) => !o)}
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-[#0B1325] border border-[#1C2E4A] hover:border-[#00E5FF]/50 transition-colors text-xs"
            >
              <span className="w-5 h-5 rounded-full bg-gradient-to-br from-[#00E5FF] to-[#168BFF] text-slate-950 flex items-center justify-center">
                <User className="w-3 h-3" />
              </span>
              <span className="hidden md:inline text-slate-200 font-medium">Flight Lab</span>
            </button>

            {profileMenuOpen && (
              <div className="absolute right-0 mt-2 w-64 rounded-xl bg-[#0B1325] border border-[#168BFF]/35 shadow-2xl p-3.5 space-y-3 z-50 text-xs">
                <div className="border-b border-[#17243B] pb-2.5">
                  <p className="font-semibold text-white">Aerospace Research Workstation</p>
                  <p className="text-[11px] font-mono text-[#00E5FF] mt-0.5 truncate">
                    UAV: {activeDesignName}
                  </p>
                </div>

                {/* 3D WebGL Graphics Quality Controls */}
                <div className="space-y-1.5">
                  <span className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <Monitor className="w-3.5 h-3.5 text-[#168BFF]" /> 3D Graphics Quality
                  </span>
                  <div className="grid grid-cols-3 gap-1">
                    {(['low', 'medium', 'high'] as GraphicsQuality[]).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => setQuality(q)}
                        className={`py-1 rounded text-[11px] font-medium capitalize border transition-colors ${
                          quality === q
                            ? 'bg-[#168BFF]/25 text-[#00E5FF] border-[#00E5FF]/50'
                            : 'bg-[#070B16] text-slate-400 border-[#1C2E4A] hover:text-slate-200'
                        }`}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="border-t border-[#17243B] pt-2 space-y-1">
                  <button
                    type="button"
                    onClick={() => navigate('reports')}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-slate-300 hover:text-white hover:bg-[#12203B]"
                  >
                    <FileText className="w-3.5 h-3.5 text-[#00E5FF]" />
                    Engineering PDF Reports
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('settings')}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-slate-300 hover:text-white hover:bg-[#12203B]"
                  >
                    <Settings className="w-3.5 h-3.5 text-[#168BFF]" />
                    Settings &amp; Validation
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Responsive Mobile & Tablet Navigation Drawer */}
      <AnimatePresence>
        {mobileNavOpen && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.16 }}
            className="xl:hidden fixed inset-x-0 top-14 bottom-0 z-30 bg-[#070B16]/98 border-t border-[#168BFF]/25 overflow-y-auto p-4 space-y-5"
          >
            <label className="block sm:hidden">
              <span className="text-[11px] text-slate-400 block mb-1">Active UAV Configuration</span>
              <select
                value={activeDesignId}
                onChange={(e) => handleSelectDesign(Number(e.target.value))}
                className="w-full bg-[#0D1526] border border-[#1C2E4A] rounded px-3 py-2 text-xs text-slate-100"
              >
                {designs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1">
              <p className="px-2 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                Primary Modules
              </p>
              {PRIMARY_NAV.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-xs font-medium ${
                      activePage === item.id
                        ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/35'
                        : 'text-slate-300 hover:bg-[#0D1526]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1">
              <p className="px-2 text-[10px] font-mono uppercase tracking-wider text-slate-500">
                Engineering Laboratories
              </p>
              {LAB_NAV.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-xs font-medium ${
                      activePage === item.id
                        ? 'bg-[#168BFF]/20 text-[#00E5FF] border border-[#00E5FF]/35'
                        : 'text-slate-300 hover:bg-[#0D1526]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {item.label}
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Animated Main Aerospace Stage */}
      <main className="flex-1 min-w-0">
        <AnimatePresence mode="wait">
          <motion.div
            key={activePage}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: 'easeOut' }}
          >
            {activePage === 'dashboard' && (
              <ResearchDashboardPage
                activeDesignId={activeDesignId}
                telemetry={telemetry.snapshot}
                telemetryHistory={telemetry.history}
                onNavigate={navigate}
              />
            )}
            {activePage === 'design-studio' && (
              <DroneDesignStudioPage
                activeDesignId={activeDesignId}
                onSelectActiveDesign={handleSelectDesign}
              />
            )}
            {activePage === 'component-library' && <ComponentLibraryPage />}
            {activePage === 'calculator' && (
              <EngineeringCalculatorPage activeDesignId={activeDesignId} />
            )}
            {activePage === 'flight-dynamics' && (
              <FlightDynamicsLabPage activeDesignId={activeDesignId} />
            )}
            {activePage === 'simulator' && (
              <DigitalTwinSimulatorPage
                activeDesignId={activeDesignId}
                snapshot={telemetry.snapshot}
                connected={telemetry.connected}
                onSendCommand={telemetry.sendCommand}
              />
            )}
            {activePage === 'control-lab' && (
              <FlightControlEngineeringPage
                activeDesignId={activeDesignId}
                snapshot={telemetry.snapshot}
                telemetryHistory={telemetry.history}
                onSendCommand={telemetry.sendCommand}
                onNavigate={navigate}
              />
            )}
            {activePage === 'pid-lab' && (
              <PIDControlLabPage
                activeDesignId={activeDesignId}
                onApplyPidToSim={(gains) => telemetry.sendCommand('set_pid', { gains })}
              />
            )}
            {activePage === 'ai-intelligence' && (
              <AIFlightIntelligencePage activeDesignId={activeDesignId} />
            )}
            {activePage === 'mission-planner' && (
              <MissionPlannerPage
                activeDesignId={activeDesignId}
                snapshot={telemetry.snapshot}
                onSendCommand={telemetry.sendCommand}
                onNavigate={navigate}
              />
            )}
            {activePage === 'telemetry' && (
              <LiveTelemetryPage
                snapshot={telemetry.snapshot}
                history={telemetry.history}
                connected={telemetry.connected}
                onClearHistory={telemetry.clearHistory}
              />
            )}
            {activePage === 'analytics' && (
              <ResearchAnalyticsPage activeDesignId={activeDesignId} />
            )}
            {activePage === 'reports' && (
              <EngineeringReportsPage activeDesignId={activeDesignId} />
            )}
            {activePage === 'settings' && <SettingsPage />}
          </motion.div>
        </AnimatePresence>
      </main>
    </div>
  );
}

export default function App() {
  return (
    <GraphicsProvider>
      <AeroNexusShell />
    </GraphicsProvider>
  );
}
