export const ROLES = ['super_admin', 'admin', 'teacher', 'principal', 'deputy_principal', 'accountant', 'student'];

export const ALL_ACTIONS = ['view', 'create', 'edit', 'delete', 'export'];

export const SBA_ACTIONS = [...ALL_ACTIONS, 'import', 'finalize'];

export const PERMISSIONS = {
  super_admin: {
    students: ALL_ACTIONS, teachers: ALL_ACTIONS, marks: ALL_ACTIONS,
    attendance: ALL_ACTIONS, payments: ['view'], reports: ALL_ACTIONS,
    settings: ALL_ACTIONS, users: ALL_ACTIONS, audit_logs: ['view'],
    schools: ALL_ACTIONS, sba: SBA_ACTIONS
  },
  admin: {
    students: ['view', 'create', 'edit', 'delete', 'export'],
    teachers: ['view', 'create', 'edit', 'delete', 'export'],
    marks: ['view', 'create', 'edit', 'delete', 'export'],
    attendance: ['view', 'create', 'edit', 'delete', 'export'],
    payments: ['view'],
    reports: ['view', 'create', 'export'],
    settings: ['view', 'edit'],
    users: ['view', 'create', 'edit', 'delete'],
    audit_logs: ['view'],
    sba: ['view', 'create', 'edit', 'delete', 'export', 'import', 'finalize']
  },
  principal: {
    students: ['view', 'create', 'edit', 'delete', 'export'],
    teachers: ['view', 'create', 'edit', 'delete', 'export'],
    marks: ['view', 'create', 'edit', 'export'],
    attendance: ['view', 'create', 'edit', 'export'],
    payments: ['view', 'create', 'edit', 'delete', 'export', 'reverse'],
    reports: ['view', 'create', 'export'],
    settings: ['view'],
    users: ['view', 'create', 'edit', 'delete'],
    audit_logs: [],
    sba: ['view', 'export']
  },
  deputy_principal: {
    students: ['view', 'create', 'edit', 'delete', 'export'],
    teachers: ['view', 'create', 'edit', 'delete', 'export'],
    marks: ['view', 'create', 'edit', 'export'],
    attendance: ['view', 'create', 'edit', 'export'],
    payments: ['view', 'export'],
    reports: ['view', 'create', 'export'],
    settings: ['view'],
    users: ['view', 'create', 'edit', 'delete'],
    audit_logs: [],
    sba: ['view', 'create', 'edit', 'export', 'import']
  },
  teacher: {
    students: ['view', 'create', 'edit', 'delete'],
    teachers: ['view'],
    marks: ['view', 'create', 'edit', 'export'],
    attendance: ['view', 'create', 'edit'],
    payments: [],
    reports: ['view', 'create', 'export'],
    settings: [],
    users: [],
    audit_logs: [],
    sba: ['view', 'create', 'edit', 'import', 'export']
  },
  accountant: {
    students: ['view'],
    teachers: [],
    marks: [],
    attendance: [],
    payments: ['view', 'create', 'edit', 'delete', 'export', 'reverse'],
    reports: ['view', 'create', 'export'],
    settings: [],
    users: [],
    audit_logs: [],
    sba: []
  },
  student: {
    students: ['view'],           // own record only — modules enforce studentId
    teachers: [],
    marks: ['view', 'export'],    // own marks
    attendance: ['view'],
    payments: ['view'],           // own fee balance on report card
    reports: ['view', 'export'],  // own report card
    settings: [],
    users: [],
    audit_logs: [],
    sba: [],
    my_progress: ['view', 'export']
  }
};

export const MENU_ACCESS = {
  super_admin: ['dashboard', 'schools', 'users', 'students', 'teachers', 'marks', 'attendance', 'payments', 'reports', 'sba', 'analytics', 'notes', 'notice_board', 'revision', 'communication', 'archive', 'settings', 'audit_logs'],
  admin: ['dashboard', 'users', 'students', 'teachers', 'marks', 'attendance', 'payments', 'reports', 'sba', 'analytics', 'notes', 'notice_board', 'revision', 'communication', 'archive', 'settings'],
  principal: ['dashboard', 'users', 'students', 'teachers', 'marks', 'attendance', 'payments', 'reports', 'sba', 'analytics', 'notes', 'notice_board', 'revision', 'communication', 'archive'],
  deputy_principal: ['dashboard', 'users', 'students', 'teachers', 'marks', 'attendance', 'payments', 'reports', 'sba', 'analytics', 'notes', 'notice_board', 'revision', 'communication', 'archive'],
  teacher: ['dashboard', 'students', 'marks', 'attendance', 'reports', 'notes', 'notice_board', 'revision', 'communication', 'sba'],
  accountant: ['dashboard', 'students', 'payments', 'reports', 'notes', 'notice_board', 'communication'],
  student: ['dashboard', 'my_progress', 'reports', 'notes', 'revision']
};

export function hasPermission(user, resource, action) {
  if (!user || !user.role) return false;
  const rolePerms = PERMISSIONS[user.role];
  if (!rolePerms || !rolePerms[resource]) return false;
  return rolePerms[resource].includes(action);
}

export function menuFor(role) {
  return MENU_ACCESS[role] || [];
}


// Route authorization is separate from navigation rendering: hiding a menu
// item must not be the only control preventing direct hash navigation.
export function canAccessPage(user, page) {
  if (!user?.role || !ROLES.includes(user.role)) return false;
  if (page === 'my_account') return true;
  return menuFor(user.role).includes(page);
}
