import type { PageTutorialConfig } from './types';

export const AGENCY_PAGE_TUTORIALS: PageTutorialConfig[] = [
  {
    tutorialId: 'AGENCY.OVERVIEW',
    routePattern: '/portal/agency',
    dashboardId: 'AGENCY',
    title: 'Agency Overview',
    summary: 'Manage your property agency workspace, team summary, and key operational shortcuts.',
    highlights: [
      'Monitor active agency members and shared property access.',
      'Navigate quickly to Members or Agency Settings.',
    ],
    steps: [
      {
        id: 'agency-overview-header',
        title: 'Agency Management',
        description: 'Coordinate your agency team and property operations from this overview.',
        targetSelector: '[data-tutorial="page-header"]',
        fallbackSelector: '[data-testid="dashboard-header-title"]',
        placement: 'bottom',
      },
      {
        id: 'agency-overview-body',
        title: 'Agency Summary',
        description: 'Review member counts and quick links to manage your agency.',
        targetSelector: 'main h2, main h1, main a[href], main button',
        placement: 'bottom',
        skipIfMissing: true,
      },
    ],
  },
  {
    tutorialId: 'AGENCY.MEMBERS',
    routePattern: '/portal/agency/members',
    dashboardId: 'AGENCY',
    title: 'Agency Members',
    summary: 'Invite, review, and manage roles for members inside your agency.',
    highlights: [
      'Control who can access shared agency listings and applications.',
      'Update member permissions or remove inactive accounts.',
    ],
    steps: [
      {
        id: 'agency-members-header',
        title: 'Agency Members',
        description: 'Manage team members and their roles within your agency.',
        targetSelector: '[data-tutorial="page-header"]',
        fallbackSelector: '[data-testid="dashboard-header-title"]',
        placement: 'bottom',
      },
      {
        id: 'agency-members-list',
        title: 'Member Directory',
        description: 'Invite new agents or update existing member roles.',
        targetSelector: 'main table thead, main h2, main input, main button',
        placement: 'bottom',
        skipIfMissing: true,
      },
    ],
  },
  {
    tutorialId: 'AGENCY.SETTINGS',
    routePattern: '/portal/agency/settings',
    dashboardId: 'AGENCY',
    title: 'Agency Settings',
    summary: 'Configure agency profile details and shared operational preferences.',
    highlights: [
      'Keep agency contact info and branding up to date.',
      'Save changes to apply across your team workspace.',
    ],
    steps: [
      {
        id: 'agency-settings-header',
        title: 'Agency Settings',
        description: 'Update your agency’s core information and defaults.',
        targetSelector: '[data-tutorial="page-header"]',
        fallbackSelector: '[data-testid="dashboard-header-title"]',
        placement: 'bottom',
      },
      {
        id: 'agency-settings-form',
        title: 'Configuration Form',
        description: 'Adjust your settings and save to persist changes.',
        targetSelector: 'main form h2, main form input, main form button, main h2, main button',
        placement: 'bottom',
        skipIfMissing: true,
      },
    ],
  },
];
