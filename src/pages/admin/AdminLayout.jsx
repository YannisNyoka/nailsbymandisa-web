import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { apiClient } from '../../lib/apiClient.js';
import { AdminTopBar } from './AdminTopBar.jsx';
import { RouteLoading } from '../../components/RouteLoading.jsx';
import {
  LayoutDashboard,
  PanelsTopLeft,
  CalendarCheck,
  CalendarDays,
  Paintbrush,
  UserCog,
  Users,
  CalendarOff,
  CreditCard,
  TicketPercent,
  Gift,
  Images,
  ShieldCheck,
  BellRing,
  Mail,
  History,
  KeyRound,
  ChartColumn,
  ArrowLeft,
  LogOut,
} from 'lucide-react';
import './AdminLayout.css';

// Per-browser, not per-account — this is purely "have I looked at this page recently",
// not data anyone else needs to see or that Claude/the server needs to read back, so
// localStorage is the right place for it (see the per-viewer-convenience guidance) rather
// than a new read-state field on the server's activityLog collection.
const ACTIVITY_LAST_SEEN_KEY = 'admin_activity_last_seen_at';

function getActivityLastSeen() {
  try {
    return localStorage.getItem(ACTIVITY_LAST_SEEN_KEY);
  } catch {
    return null;
  }
}

function setActivityLastSeen(iso) {
  try {
    localStorage.setItem(ACTIVITY_LAST_SEEN_KEY, iso);
  } catch {
    // Private window / blocked storage — the badge just won't persist across visits,
    // not worth interrupting anything over.
  }
}

// Flat list (no category grouping) to match the reference dashboard's sidebar. Icons are
// lucide-react line icons (one consistent, professional set app-wide), not emoji.
const NAV_ITEMS = [
  { to: '/admin', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/admin/homepage', label: 'Homepage', icon: PanelsTopLeft },
  { to: '/admin/appointments', label: 'Appointments', icon: CalendarCheck },
  { to: '/admin/schedule', label: 'Schedule', icon: CalendarDays },
  { to: '/admin/services', label: 'Services', icon: Paintbrush },
  { to: '/admin/staff', label: 'Staff', icon: UserCog },
  { to: '/admin/clients', label: 'Clients', icon: Users },
  { to: '/admin/availability', label: 'Availability', icon: CalendarOff },
  { to: '/admin/payments', label: 'Payments', icon: CreditCard },
  { to: '/admin/discount-codes', label: 'Discount codes', icon: TicketPercent },
  { to: '/admin/gift-cards', label: 'Gift cards', icon: Gift },
  { to: '/admin/gallery', label: 'Gallery', icon: Images },
  { to: '/admin/gallery-moderation', label: 'Gallery moderation', icon: ShieldCheck },
  { to: '/admin/compose-notification', label: 'Send notification', icon: BellRing },
  { to: '/admin/enquiries', label: 'Enquiries', icon: Mail },
  { to: '/admin/activity', label: 'Activity', icon: History },
  { to: '/admin/users', label: 'Admin users', icon: KeyRound },
  { to: '/admin/analytics', label: 'Analytics', icon: ChartColumn },
];

// A linked staff login (role 'staff') only ever sees what concerns them — their own
// appointments, schedule and overview — never the full salon-wide admin surface. This is
// a UX convenience (hide the nav, redirect away from other pages); the real boundary is
// server-side scoping in every admin route (see requirePermissionOrStaffSelf).
// How stale the sidebar badges may get while clicking between admin pages.
const BADGE_REFRESH_MS = 60_000;

const STAFF_ALLOWED_PATHS = ['/admin', '/admin/appointments', '/admin/schedule'];
const STAFF_NAV_ITEMS = NAV_ITEMS.filter((item) => STAFF_ALLOWED_PATHS.includes(item.to));

export function AdminLayout() {
  const [navOpen, setNavOpen] = useState(false);
  const [unpaidCount, setUnpaidCount] = useState(0);
  const [unseenActivityCount, setUnseenActivityCount] = useState(0);
  // Unlike Activity's per-browser "seen since" marker, enquiries have a real server-side
  // isRead flag — so this badge is the same unread count the Enquiries page shows, and
  // that page pushes fresh counts back up (via outlet context) after Mark read.
  const [unreadEnquiriesCount, setUnreadEnquiriesCount] = useState(0);
  // The count shown next to the page title in AdminTopBar (e.g. "Appointments 415") —
  // each page sets it via useOutletContext()'s setPageCount, typically from the same
  // `total` its own filtered list fetch already returns, so it tracks the active filters
  // for free. Reset to null on every navigation so a page that doesn't set one (most of
  // them) doesn't keep showing the previous page's number.
  const [pageCount, setPageCount] = useState(null);
  const location = useLocation();
  const { user, logout } = useAuth();
  const isStaff = user?.role === 'staff';
  const navItems = isStaff ? STAFF_NAV_ITEMS : NAV_ITEMS;
  const activeItem = navItems.find((item) =>
    item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)
  );

  // The three sidebar badges (unpaid appointments, unseen activity, unread enquiries).
  // These used to be re-fetched — three API calls — on every single sidebar click. Now
  // they're fetched together, at most once per BADGE_REFRESH_MS while clicking around,
  // and again whenever the tab comes back into view after that long. Pages whose actions
  // change a count force an immediate refresh via the outlet context's refreshBadges
  // (e.g. cancelling or deleting an unpaid appointment); the Enquiries page pushes its own
  // fresh unread count straight in. Admin-only (all three come from admin-scoped
  // endpoints). Hooks run unconditionally (the isStaff check is inside), since the staff
  // redirect below is an early return and the Rules of Hooks forbid varying hook counts.
  const lastBadgeFetchRef = useRef(0);
  const refreshBadges = useCallback(() => {
    if (isStaff) return;
    lastBadgeFetchRef.current = Date.now();
    apiClient
      .get('/appointments?status=pending_payment&pageSize=1')
      .then(({ total }) => setUnpaidCount(total))
      .catch(() => {});
    if (!window.location.pathname.startsWith('/admin/activity')) {
      apiClient
        .get('/admin/activity?page=1&pageSize=30')
        .then(({ entries }) => {
          const lastSeen = getActivityLastSeen();
          // First time ever (no stored marker) — start counting from now rather than
          // surprising a brand-new admin with a big "unseen" number for history that
          // predates them ever looking at this page at all.
          if (!lastSeen) {
            setActivityLastSeen(new Date().toISOString());
            setUnseenActivityCount(0);
            return;
          }
          const lastSeenTime = new Date(lastSeen).getTime();
          setUnseenActivityCount(entries.filter((e) => new Date(e.createdAt).getTime() > lastSeenTime).length);
        })
        .catch(() => {});
    }
    apiClient
      .get('/contact')
      .then(({ unreadCount }) => setUnreadEnquiriesCount(unreadCount ?? 0))
      // An admin without the enquiries permission gets a 403 here — no badge, nothing to show.
      .catch(() => {});
  }, [isStaff]);

  useEffect(() => {
    if (isStaff) return;
    // Visiting the Activity page itself clears its own badge instead of counting it —
    // immediately, no request needed.
    if (location.pathname.startsWith('/admin/activity')) {
      setActivityLastSeen(new Date().toISOString());
      setUnseenActivityCount(0);
    }
    if (Date.now() - lastBadgeFetchRef.current >= BADGE_REFRESH_MS) refreshBadges();
  }, [location.pathname, isStaff, refreshBadges]);

  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === 'visible' && Date.now() - lastBadgeFetchRef.current >= BADGE_REFRESH_MS) {
        refreshBadges();
      }
    }
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshBadges]);

  useEffect(() => {
    setPageCount(null);
  }, [location.pathname]);

  // Below the desktop breakpoint the nav is a slide-in drawer over the page (CSS), not
  // part of the normal document flow — without this, the page underneath would still
  // scroll along with it, which reads as broken on touch (the drawer appearing to drift
  // instead of staying put). Desktop never sets navOpen true (the toggle that would is
  // hidden there), so this is a no-op at that width.
  useEffect(() => {
    document.body.style.overflow = navOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [navOpen]);

  if (isStaff && !STAFF_ALLOWED_PATHS.some((p) => (p === '/admin' ? location.pathname === p : location.pathname.startsWith(p)))) {
    return <Navigate to="/admin" replace />;
  }

  const navBadge = (to) => {
    if (to === '/admin/appointments') return unpaidCount;
    if (to === '/admin/activity') return unseenActivityCount;
    if (to === '/admin/enquiries') return unreadEnquiriesCount;
    return 0;
  };

  return (
    <div className="admin-layout">
      {/* Mobile only (CSS) — dims and blocks the page behind the slide-in nav drawer,
          and closing it this way (tap anywhere outside the drawer) is the same
          convention every off-canvas mobile nav uses. */}
      {navOpen && <button type="button" className="admin-layout__nav-backdrop" aria-label="Close menu" onClick={() => setNavOpen(false)} />}
      <nav className={`admin-layout__nav${navOpen ? ' admin-layout__nav--open' : ''}`} aria-label="Admin">
        <div className="admin-layout__nav-header">
          <img src="/brand/logo-lockup.png" alt="NailsByMandisa" className="admin-layout__nav-logo" />
          <p className="admin-layout__nav-caption">Admin panel</p>
        </div>
        <div className="admin-layout__nav-links">
          {navItems.map((item) => {
            const badge = navBadge(item.to);
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setNavOpen(false)}
                className={({ isActive }) => `admin-layout__nav-link${isActive ? ' admin-layout__nav-link--active' : ''}`}
              >
                <item.icon className="admin-layout__nav-icon" size={18} aria-hidden="true" />
                {item.label}
                {badge > 0 && <span className="admin-layout__nav-badge">{badge > 99 ? '99+' : badge}</span>}
              </NavLink>
            );
          })}
        </div>
        <div className="admin-layout__nav-footer">
          <NavLink to="/" className="admin-layout__nav-back">
            <ArrowLeft size={16} aria-hidden="true" /> Back to site
          </NavLink>
          <button type="button" className="admin-layout__nav-logout" onClick={logout}>
            <LogOut size={16} aria-hidden="true" /> Log out
          </button>
        </div>
      </nav>
      <div className="admin-layout__content">
        {/* Below 700px the full nav is long enough that showing it expanded would push
            every page's content below the fold, so it's collapsed behind this toggle
            (merged into the top bar's own row, not a separate block above it — a single
            clean header, not two stacked ones) by default on mobile; always visible on
            desktop regardless of navOpen, where the toggle itself is hidden (see CSS). */}
        <AdminTopBar
          title={activeItem?.label || 'Admin'}
          unpaidCount={unpaidCount}
          count={pageCount}
          navOpen={navOpen}
          onToggleNav={() => setNavOpen((open) => !open)}
        />
        <div className="admin-layout__page">
          <Suspense fallback={<RouteLoading />}>
            <Outlet context={{ setPageCount, setUnreadEnquiriesCount, refreshBadges }} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
