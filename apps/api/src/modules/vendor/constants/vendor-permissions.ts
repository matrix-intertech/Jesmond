export interface VendorPermissionDefinition {
  key: string;
  module: string;
  resource: string;
  action: string;
  label: string;
  description: string;
  ownerOnly?: boolean;
}

export const OWNER_PROTECTED_PERMISSIONS = [
  'vendor.account.security',
  'vendor.subscriptions.manage',
] as const;

export const VENDOR_PERMISSIONS: VendorPermissionDefinition[] = [
  // Overview
  { key: 'vendor.overview.view', module: 'overview', resource: 'overview', action: 'view', label: 'View Vendor Overview', description: 'View vendor dashboard metrics and status cards.' },
  // Profile
  { key: 'vendor.profile.view', module: 'profile', resource: 'profile', action: 'view', label: 'View Business Profile', description: 'View vendor storefront profiles and categories.' },
  { key: 'vendor.profile.update', module: 'profile', resource: 'profile', action: 'update', label: 'Edit Business Profile', description: 'Create or update vendor business profiles.' },
  // Branches
  { key: 'vendor.branches.view', module: 'branches', resource: 'branches', action: 'view', label: 'View Branches', description: 'View vendor operating locations and branches.' },
  { key: 'vendor.branches.create', module: 'branches', resource: 'branches', action: 'create', label: 'Create Branches', description: 'Add new vendor operating locations.' },
  { key: 'vendor.branches.update', module: 'branches', resource: 'branches', action: 'update', label: 'Update Branches', description: 'Edit branch details and primary status.' },
  { key: 'vendor.branches.delete', module: 'branches', resource: 'branches', action: 'delete', label: 'Deactivate Branches', description: 'Deactivate or remove vendor locations.' },
  // Catalogue
  { key: 'vendor.catalogue.view', module: 'catalogue', resource: 'catalogue', action: 'view', label: 'View Catalogue', description: 'View offerings, pricing tiers, availability, and inventory.' },
  { key: 'vendor.catalogue.create', module: 'catalogue', resource: 'catalogue', action: 'create', label: 'Create Catalogue Items', description: 'Create new vendor product or service offerings.' },
  { key: 'vendor.catalogue.update', module: 'catalogue', resource: 'catalogue', action: 'update', label: 'Update Catalogue & Inventory', description: 'Edit offerings, pricing, availability, and stock.' },
  { key: 'vendor.catalogue.delete', module: 'catalogue', resource: 'catalogue', action: 'delete', label: 'Delete Catalogue Items', description: 'Archive or delete vendor offerings.' },
  // Procurement Orders
  { key: 'vendor.orders.view', module: 'orders', resource: 'orders', action: 'view', label: 'View Orders', description: 'View B2B procurement orders.' },
  { key: 'vendor.orders.accept', module: 'orders', resource: 'orders', action: 'accept', label: 'Accept Orders', description: 'Accept incoming procurement orders.' },
  { key: 'vendor.orders.reject', module: 'orders', resource: 'orders', action: 'reject', label: 'Reject Orders', description: 'Reject incoming procurement orders.' },
  { key: 'vendor.orders.update', module: 'orders', resource: 'orders', action: 'update', label: 'Update Order Fulfilment', description: 'Move orders to fulfilment and mark completed.' },
  { key: 'vendor.orders.payment.update', module: 'orders', resource: 'orders', action: 'payment.update', label: 'Update Order Payment Status', description: 'Update procurement order payment tracking status.' },
  { key: 'vendor.orders.credit.update', module: 'orders', resource: 'orders', action: 'credit.update', label: 'Manage Credit Order Designation', description: 'Mark or unmark procurement orders as Credit Orders.' },
  // Invoice History
  { key: 'vendor.invoices.view', module: 'invoices', resource: 'invoices', action: 'view', label: 'View Invoices', description: 'View invoice history and download invoice PDFs.' },
  { key: 'vendor.invoices.create', module: 'invoices', resource: 'invoices', action: 'create', label: 'Create Invoices', description: 'Create draft invoices from procurement orders.' },
  { key: 'vendor.invoices.update', module: 'invoices', resource: 'invoices', action: 'update', label: 'Edit Draft Invoices', description: 'Edit draft invoice due dates and notes.' },
  { key: 'vendor.invoices.submit', module: 'invoices', resource: 'invoices', action: 'submit', label: 'Submit Invoices', description: 'Submit draft invoices to buyers.' },
  { key: 'vendor.invoices.cancel', module: 'invoices', resource: 'invoices', action: 'cancel', label: 'Cancel Invoices', description: 'Cancel unpaid draft or submitted invoices.' },
  // Credit Sales
  { key: 'vendor.credit_sales.view', module: 'credit_sales', resource: 'credit_sales', action: 'view', label: 'View Credit Sales', description: 'View outstanding buyer balances and overdue invoices.' },
  { key: 'vendor.credit_sales.reconcile', module: 'credit_sales', resource: 'credit_sales', action: 'reconcile', label: 'Reconcile Credit Sales', description: 'Reconcile invoice balances against vendor payments.' },
  // Vendor Payments
  { key: 'vendor.payments.view', module: 'payments', resource: 'payments', action: 'view', label: 'View Vendor Payments', description: 'View buyer-recorded offline payment records.' },
  { key: 'vendor.payments.confirm', module: 'payments', resource: 'payments', action: 'confirm', label: 'Confirm Payments', description: 'Confirm receipt of offline payments and record refunds.' },
  { key: 'vendor.payments.dispute', module: 'payments', resource: 'payments', action: 'dispute', label: 'Dispute Payments', description: 'Dispute invalid or unmatched offline payment claims.' },
  // RFQs & Quotations
  { key: 'vendor.rfqs.view', module: 'rfqs', resource: 'rfqs', action: 'view', label: 'View RFQs & Quotations', description: 'View buyer RFQ invitations and quotations.' },
  { key: 'vendor.rfqs.create', module: 'rfqs', resource: 'rfqs', action: 'create', label: 'Create Quotations', description: 'Create draft quotations for RFQs.' },
  { key: 'vendor.rfqs.update', module: 'rfqs', resource: 'rfqs', action: 'update', label: 'Edit Quotations', description: 'Update draft quotations and attachments.' },
  { key: 'vendor.rfqs.submit', module: 'rfqs', resource: 'rfqs', action: 'submit', label: 'Submit Quotations', description: 'Submit quotations to buyer organizations.' },
  // Reviews
  { key: 'vendor.reviews.view', module: 'reviews', resource: 'reviews', action: 'view', label: 'View Reviews', description: 'View buyer ratings and reviews.' },
  { key: 'vendor.reviews.reply', module: 'reviews', resource: 'reviews', action: 'reply', label: 'Reply to Reviews', description: 'Post vendor responses on approved reviews.' },
  // Messages
  { key: 'vendor.messages.view', module: 'messages', resource: 'messages', action: 'view', label: 'View B2B Messages', description: 'View buyer-vendor conversations.' },
  { key: 'vendor.messages.send', module: 'messages', resource: 'messages', action: 'send', label: 'Send B2B Messages', description: 'Send messages and attachments to buyers.' },
  // Verification & Licences
  { key: 'vendor.verification.view', module: 'verification', resource: 'verification', action: 'view', label: 'View Verification & Licences', description: 'View business verification and ABN status.' },
  { key: 'vendor.verification.upload', module: 'verification', resource: 'verification', action: 'upload', label: 'Upload Verification Documents', description: 'Submit ABN exemptions and credential documents.' },
  { key: 'vendor.verification.update', module: 'verification', resource: 'verification', action: 'update', label: 'Submit Vendor Onboarding', description: 'Submit vendor onboarding for verification.' },
  // Employees
  { key: 'vendor.employees.view', module: 'employees', resource: 'employees', action: 'view', label: 'View Employees', description: 'View vendor employees and invitations.' },
  { key: 'vendor.employees.invite', module: 'employees', resource: 'employees', action: 'invite', label: 'Invite Employees', description: 'Invite new employees and resend invitations.' },
  { key: 'vendor.employees.update', module: 'employees', resource: 'employees', action: 'update', label: 'Edit Employees', description: 'Update employee roles and branch assignments.' },
  { key: 'vendor.employees.deactivate', module: 'employees', resource: 'employees', action: 'deactivate', label: 'Deactivate / Revoke Employees', description: 'Deactivate employees or revoke invitations.' },
  // Roles
  { key: 'vendor.roles.view', module: 'roles', resource: 'roles', action: 'view', label: 'View Roles & Permissions', description: 'View vendor roles and permission matrices.' },
  { key: 'vendor.roles.create', module: 'roles', resource: 'roles', action: 'create', label: 'Create Custom Roles', description: 'Create new custom vendor roles.' },
  { key: 'vendor.roles.update', module: 'roles', resource: 'roles', action: 'update', label: 'Update Roles', description: 'Edit custom role names and permissions.' },
  { key: 'vendor.roles.delete', module: 'roles', resource: 'roles', action: 'delete', label: 'Delete Roles', description: 'Delete unused custom vendor roles.' },
  // Activity Logs
  { key: 'vendor.activity_logs.view', module: 'activity_logs', resource: 'activity_logs', action: 'view', label: 'View Activity Logs', description: 'View vendor employee and role audit history.' },
  // Owner-protected
  { key: 'vendor.account.security', module: 'account', resource: 'account', action: 'security', label: 'Account Security & Ownership (Owner Only)', description: 'Deactivate/reactivate vendor account and manage ownership.', ownerOnly: true },
  { key: 'vendor.subscriptions.manage', module: 'subscriptions', resource: 'subscriptions', action: 'manage', label: 'Manage Subscriptions (Owner Only)', description: 'Manage vendor subscription plans and Stripe billing.', ownerOnly: true },
];

export const ALL_VENDOR_PERMISSION_KEYS = VENDOR_PERMISSIONS.map((p) => p.key);

export interface SystemVendorRoleTemplate {
  name: string;
  slug: string;
  description: string;
  isSystem: boolean;
  isProtected: boolean;
  permissions: string[];
}

const NON_OWNER_PERMISSIONS = VENDOR_PERMISSIONS.filter((p) => !p.ownerOnly).map(
  (p) => p.key,
);

export const SYSTEM_VENDOR_ROLE_TEMPLATES: SystemVendorRoleTemplate[] = [
  {
    name: 'Owner',
    slug: 'owner',
    description: 'Full unrestricted control over the vendor account, employees, roles, billing, and security.',
    isSystem: true,
    isProtected: true,
    permissions: ['*'],
  },
  {
    name: 'Admin',
    slug: 'admin',
    description: 'Full operational and team management access excluding owner-only security and subscription billing.',
    isSystem: true,
    isProtected: true,
    permissions: NON_OWNER_PERMISSIONS,
  },
  {
    name: 'Manager',
    slug: 'manager',
    description: 'Manages catalogue, procurement orders, invoices, credit sales, RFQs, and buyer communications.',
    isSystem: true,
    isProtected: false,
    permissions: [
      'vendor.overview.view',
      'vendor.profile.view',
      'vendor.branches.view',
      'vendor.branches.create',
      'vendor.branches.update',
      'vendor.catalogue.view',
      'vendor.catalogue.create',
      'vendor.catalogue.update',
      'vendor.catalogue.delete',
      'vendor.orders.view',
      'vendor.orders.payment.update',
      'vendor.orders.credit.update',
      'vendor.orders.accept',
      'vendor.orders.reject',
      'vendor.orders.update',
      'vendor.orders.payment.update',
      'vendor.orders.credit.update',
      'vendor.invoices.view',
      'vendor.invoices.create',
      'vendor.invoices.update',
      'vendor.invoices.submit',
      'vendor.credit_sales.view',
      'vendor.credit_sales.reconcile',
      'vendor.payments.view',
      'vendor.payments.confirm',
      'vendor.payments.dispute',
      'vendor.rfqs.view',
      'vendor.rfqs.create',
      'vendor.rfqs.update',
      'vendor.rfqs.submit',
      'vendor.reviews.view',
      'vendor.reviews.reply',
      'vendor.messages.view',
      'vendor.messages.send',
      'vendor.verification.view',
      'vendor.employees.view',
      'vendor.activity_logs.view',
    ],
  },
  {
    name: 'Accounts Manager',
    slug: 'accounts-manager',
    description: 'Manages invoices, credit sales, and offline payment confirmation/disputes.',
    isSystem: true,
    isProtected: false,
    permissions: [
      'vendor.overview.view',
      'vendor.orders.view',
      'vendor.orders.payment.update',
      'vendor.orders.credit.update',
      'vendor.invoices.view',
      'vendor.invoices.create',
      'vendor.invoices.update',
      'vendor.invoices.submit',
      'vendor.invoices.cancel',
      'vendor.credit_sales.view',
      'vendor.credit_sales.reconcile',
      'vendor.payments.view',
      'vendor.payments.confirm',
      'vendor.payments.dispute',
      'vendor.activity_logs.view',
    ],
  },
  {
    name: 'Catalogue Manager',
    slug: 'catalogue-manager',
    description: 'Manages vendor catalogue offerings, pricing tiers, availability, and inventory.',
    isSystem: true,
    isProtected: false,
    permissions: [
      'vendor.overview.view',
      'vendor.profile.view',
      'vendor.branches.view',
      'vendor.catalogue.view',
      'vendor.catalogue.create',
      'vendor.catalogue.update',
      'vendor.catalogue.delete',
      'vendor.rfqs.view',
    ],
  },
  {
    name: 'Employee',
    slug: 'employee',
    description: 'Standard read-only operational access across assigned branches.',
    isSystem: true,
    isProtected: false,
    permissions: [
      'vendor.overview.view',
      'vendor.catalogue.view',
      'vendor.orders.view',
      'vendor.orders.payment.update',
      'vendor.orders.credit.update',
      'vendor.invoices.view',
      'vendor.credit_sales.view',
      'vendor.payments.view',
      'vendor.rfqs.view',
      'vendor.reviews.view',
      'vendor.messages.view',
    ],
  },
];
