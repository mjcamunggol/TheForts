import { useState, useEffect, useCallback } from 'react';
import Req from '../../components/Req.jsx';
import { Lock } from 'lucide-react';
import { api } from '../../api/client.js';
import { groupPermissions, toggleGroup, errorText } from '../lib/portal.js';

const card = 'forts-surface rounded-3xl overflow-hidden';
const field =
  'mt-1 w-full px-3.5 py-2 rounded-xl bg-white border border-[#E6DDD0] text-sm font-normal text-[#102E46] focus:outline-none focus:border-[#102E46]';
const primary =
  'px-5 py-2.5 rounded-full bg-[#102E46] hover:bg-[#153B59] text-[#FAF7F2] text-xs font-semibold cursor-pointer disabled:opacity-50';
const small = 'px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer disabled:opacity-50';
const danger = `${small} bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200`;
const plain = `${small} bg-[#FAF7F2] hover:border-[#102E46] text-[#102E46] border border-[#E6DDD0]`;
const pill = (on) =>
  `inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
    on
      ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
      : 'bg-[#E6DDD0]/80 text-[#102E46]/70'
  }`;
const fmt = (iso) => (iso ? new Date(iso).toLocaleString() : 'Never');
const EMPTY_ROLE = { id: null, name: '', requires2fa: false, permissions: [], isSystem: false };

export default function UsersRolesTab({ session, onSignedOut, flash }) {
  const can = (p) => session.permissions.includes(p);
  const canUsers = can('users.manage');
  const canRoles = can('roles.manage');
  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [panel, setPanel] = useState(null);
  const [draft, setDraft] = useState(null);

  const fail = useCallback(
    (res) => {
      if (res.status === 401) onSignedOut(true);
      else setError(errorText(res));
    },
    [onSignedOut]
  );

  useEffect(() => {
    let live = true;
    (async () => {
      const [u, r, p] = await Promise.all([
        canUsers ? api('/users') : null,
        canRoles ? api('/roles') : null,
        canRoles ? api('/permissions') : null
      ]);
      if (!live) return;
      const bad = [u, r, p].find((x) => x && !x.ok);
      if (bad) return fail(bad);
      if (u) setUsers(u.data.items);
      if (r) setRoles(r.data.items);
      else if (u) setRoles(u.data.roles);
      if (p) setCatalog(p.data.items);
    })();
    return () => {
      live = false;
    };
  }, [canUsers, canRoles, reload, fail]);

  const act = async (path, method, body, done) => {
    if (busy) return false;
    setBusy(true);
    setError('');
    const res = await api(path, { method, body });
    setBusy(false);
    if (!res.ok) {
      fail(res);
      return false;
    }
    if (done) flash(done);
    setReload((n) => n + 1);
    return res.data || true;
  };

  const roleById = (id) => roles.find((r) => r.id === id);
  const locked = (u) => (roleById(u.role.id)?.isSystem ?? false) && !session.role.isSystem;
  const assignable = roles.filter((r) => !r.isSystem || session.role.isSystem);

  const submitPanel = async (e) => {
    e.preventDefault();
    const f = panel;
    let ok;
    if (f.kind === 'add') {
      ok = await act(
        '/users',
        'POST',
        {
          username: f.username,
          displayName: f.displayName,
          email: f.email,
          roleId: Number(f.roleId),
          password: f.password,
          requireChange: true
        },
        'Staff account created.'
      );
    } else if (f.kind === 'edit') {
      ok = await act(
        `/users/${f.id}`,
        'PATCH',
        {
          displayName: f.displayName,
          email: f.email,
          ...(f.roleId && f.roleId !== f.origRoleId ? { roleId: Number(f.roleId) } : {})
        },
        'Account updated.'
      );
    } else {
      ok = await act(
        `/users/${f.id}/reset-password`,
        'POST',
        { password: f.password, requireChange: f.requireChange },
        'Password reset. They were signed out everywhere.'
      );
    }
    if (ok) setPanel(null);
  };

  const openHistory = async (u, page = 1) => {
    if (busy) return undefined;
    setBusy(true);
    const res = await api(`/users/${u.id}/logins?page=${page}`);
    setBusy(false);
    if (!res.ok) return fail(res);
    setError('');
    setPanel({ kind: 'history', user: u, ...res.data });
    return undefined;
  };

  const pickRole = (r) => setDraft(r ? { ...r } : EMPTY_ROLE);
  const toggleKey = (key) =>
    setDraft((d) => ({
      ...d,
      permissions: d.permissions.includes(key)
        ? d.permissions.filter((k) => k !== key)
        : [...d.permissions, key]
    }));
  const saveRole = async () => {
    const body = ownRole
      ? { name: draft.name }
      : { name: draft.name, requires2fa: draft.requires2fa, permissions: draft.permissions };
    if (draft.id) await act(`/roles/${draft.id}`, 'PATCH', body, 'Role saved.');
    else {
      const made = await act('/roles', 'POST', body, 'Role created.');
      if (made) setDraft((d) => ({ ...d, id: made.id, userCount: 0 }));
    }
  };
  const deleteRole = async () => {
    if (await act(`/roles/${draft.id}`, 'DELETE', undefined, 'Role deleted.')) setDraft(null);
  };

  const setP = (patch) => setPanel((p) => ({ ...p, ...patch }));
  const lockedRole = !!draft?.isSystem;
  const ownRole = !!draft?.id && draft.id === session.role.id;
  const permsLocked = lockedRole || ownRole;

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-semibold">
          {error}
        </div>
      )}

      {canUsers && (
        <div className={card}>
          <div className="p-5 sm:p-6 border-b border-[#E6DDD0]/80 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-2xl font-brand-serif font-medium text-[#102E46]">
                Staff Accounts
              </h2>
              <p className="text-xs text-[#102E46]/65">
                Assign usernames and starting passwords. Staff can update their password after
                signing in.
              </p>
            </div>
            {canRoles && (
              <button
                type="button"
                disabled={busy}
                className={primary}
                onClick={() =>
                  setPanel({
                    kind: 'add',
                    username: '',
                    displayName: '',
                    email: '',
                    roleId: '',
                    password: ''
                  })
                }
              >
                + Add staff
              </button>
            )}
          </div>

          {panel && (
            <form
              onSubmit={submitPanel}
              className="p-5 sm:p-6 border-b border-[#E6DDD0]/80 bg-[#FAF7F2] grid sm:grid-cols-2 gap-3 text-xs font-semibold text-[#102E46] animate-step-enter"
            >
              {panel.kind === 'history' ? (
                <div className="sm:col-span-2">
                  <p className="text-sm font-semibold text-[#102E46] mb-2">
                    Sign-in history for {panel.user.username} ({panel.total} events)
                  </p>
                  <ul className="font-normal font-mono text-xs text-[#102E46]/75 space-y-1">
                    {panel.items.map((h, i) => (
                      <li key={i}>
                        {fmt(h.createdAt)} · {h.event}
                        {h.ip ? ` · ${h.ip}` : ''}
                      </li>
                    ))}
                    {!panel.items.length && <li>No events yet.</li>}
                  </ul>
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      disabled={busy || panel.page <= 1}
                      className={plain}
                      onClick={() => openHistory(panel.user, panel.page - 1)}
                    >
                      Newer
                    </button>
                    <button
                      type="button"
                      disabled={busy || panel.page * panel.pageSize >= panel.total}
                      className={plain}
                      onClick={() => openHistory(panel.user, panel.page + 1)}
                    >
                      Older
                    </button>
                    <button type="button" className={plain} onClick={() => setPanel(null)}>
                      Close
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="sm:col-span-2 text-base font-brand-serif font-medium text-[#102E46]">
                    {panel.kind === 'add'
                      ? 'Add staff account'
                      : panel.kind === 'edit'
                      ? `Edit ${panel.username}`
                      : `Reset password for ${panel.username}`}
                  </p>
                  {panel.kind === 'add' && (
                    <label>
                      Username
                      <Req />
                      <input
                        required
                        className={field}
                        value={panel.username}
                        onChange={(e) => setP({ username: e.target.value })}
                      />
                    </label>
                  )}
                  {panel.kind !== 'reset' && (
                    <>
                      <label>
                        Display name
                        <Req />
                        <input
                          required
                          className={field}
                          value={panel.displayName}
                          onChange={(e) => setP({ displayName: e.target.value })}
                        />
                      </label>
                      <label>
                        Email
                        <input
                          type="email"
                          className={field}
                          value={panel.email}
                          onChange={(e) => setP({ email: e.target.value })}
                        />
                      </label>
                      {canUsers && (
                        <label>
                          Role
                          <Req />
                          <select
                            required
                            className={field}
                            value={panel.roleId}
                            onChange={(e) => setP({ roleId: e.target.value })}
                          >
                            <option value="">Choose a role</option>
                            {assignable.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </>
                  )}
                  {panel.kind !== 'edit' && (
                    <label>
                      {panel.kind === 'add' ? 'Starting password' : 'New password'}
                      <Req />
                      <input
                        required
                        type="password"
                        autoComplete="new-password"
                        minLength={10}
                        className={field}
                        value={panel.password}
                        onChange={(e) => setP({ password: e.target.value })}
                      />
                      <span className="font-normal text-[11px] text-[#102E46]/60 block mt-1">
                        At least 10 characters, not containing the username.
                      </span>
                    </label>
                  )}
                  {panel.kind === 'reset' && (
                    <label className="flex items-center gap-2 self-end cursor-pointer">
                      <input
                        type="checkbox"
                        checked={panel.requireChange}
                        onChange={(e) => setP({ requireChange: e.target.checked })}
                        className="accent-[#102E46]"
                      />
                      <span>Must change it at next sign-in</span>
                    </label>
                  )}
                  <div className="sm:col-span-2 flex gap-2 pt-1">
                    <button type="submit" disabled={busy} className={primary}>
                      Save
                    </button>
                    <button type="button" className={plain} onClick={() => setPanel(null)}>
                      Cancel
                    </button>
                  </div>
                </>
              )}
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F4EFE6] text-[#102E46] border-b border-[#E6DDD0] font-semibold">
                <tr>
                  <th className="py-3 px-4">Name</th>
                  <th className="py-3 px-4">Username</th>
                  <th className="py-3 px-4">Email</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Last sign-in</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]/60">
                {users.map((u) => {
                  const sys = roleById(u.role.id)?.isSystem;
                  return (
                    <tr key={u.id} className="hover:bg-[#FAF7F2]/80">
                      <td className="py-3.5 px-4 font-semibold text-[#102E46]">{u.displayName}</td>
                      <td className="py-3.5 px-4 font-mono text-[#102E46]/80">{u.username}</td>
                      <td className="py-3.5 px-4 text-[#102E46]/60">{u.email || '—'}</td>
                      <td className="py-3.5 px-4 font-medium text-[#9E7D4E]">
                        {sys ? 'Resort owner' : u.role.name}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[11px] text-[#102E46]/65">
                        {fmt(u.lastLoginAt)}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className={pill(u.isActive)}>
                          {u.isActive ? 'Active' : 'Turned off'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-1.5">
                        {locked(u) ? (
                          <span className="inline-flex items-center gap-1 text-[#102E46]/55 font-medium">
                            <Lock className="w-3.5 h-3.5 text-[#9E7D4E]" />
                            <span>Locked account</span>
                          </span>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              className={plain}
                              onClick={() =>
                                setPanel({
                                  kind: 'edit',
                                  id: u.id,
                                  username: u.username,
                                  displayName: u.displayName,
                                  email: u.email || '',
                                  roleId: String(u.role.id),
                                  origRoleId: String(u.role.id)
                                })
                              }
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              className={plain}
                              onClick={() =>
                                setPanel({
                                  kind: 'reset',
                                  id: u.id,
                                  username: u.username,
                                  password: '',
                                  requireChange: true
                                })
                              }
                            >
                              Reset password
                            </button>
                            {u.id !== session.user.id && (
                              <button
                                type="button"
                                disabled={busy}
                                className={u.isActive ? danger : plain}
                                onClick={() =>
                                  act(
                                    `/users/${u.id}`,
                                    'PATCH',
                                    { isActive: !u.isActive },
                                    u.isActive ? 'Account turned off.' : 'Account turned on.'
                                  )
                                }
                              >
                                {u.isActive ? 'Turn off' : 'Turn on'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              className={plain}
                              onClick={() =>
                                act(
                                  `/users/${u.id}/revoke-sessions`,
                                  'POST',
                                  undefined,
                                  'Signed out everywhere.'
                                )
                              }
                            >
                              Sign out everywhere
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              className={plain}
                              onClick={() => openHistory(u)}
                            >
                              History
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {canRoles && (
        <div className={card}>
          <div className="p-5 sm:p-6 border-b border-[#E6DDD0]/80">
            <h2 className="text-2xl font-brand-serif font-medium text-[#102E46]">Roles</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {roles.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => pickRole(r)}
                  className={`px-3.5 py-2 rounded-full text-xs font-semibold cursor-pointer flex items-center gap-1.5 border ${
                    draft?.id === r.id
                      ? 'bg-[#102E46] border-[#102E46] text-[#FAF7F2]'
                      : 'bg-[#FAF7F2] hover:border-[#102E46] border-[#E6DDD0] text-[#102E46]'
                  }`}
                >
                  {r.isSystem && <Lock className="w-3 h-3 text-[#C2A06B]" />}
                  <span>{r.name}</span>
                  <span className="font-normal opacity-70">
                    {r.isSystem
                      ? "can't be changed"
                      : `${r.userCount} user${r.userCount === 1 ? '' : 's'}`}
                  </span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => pickRole(null)}
                className={`${primary} !py-2`}
              >
                + New role
              </button>
            </div>
            {!draft && (
              <p className="mt-3 text-xs text-[#102E46]/60">
                Select a role to view or adjust its permissions, or create a new role.
              </p>
            )}
          </div>

          {draft && (
            <div className="p-5 sm:p-6 space-y-4 animate-step-enter">
              <label className="block text-xs font-semibold text-[#102E46]">
                Role name
                <Req />
                <input
                  disabled={lockedRole}
                  className={field}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold text-[#102E46] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={permsLocked}
                  checked={lockedRole || draft.requires2fa}
                  onChange={(e) => setDraft({ ...draft, requires2fa: e.target.checked })}
                  className="accent-[#102E46]"
                />
                <span>Ask for an email code at sign-in (2FA)</span>
              </label>
              {lockedRole && (
                <p className="text-xs text-[#102E46]/60">
                  Admin is locked: it has full permissions and always uses 2FA.
                </p>
              )}
              {ownRole && (
                <p className="text-xs text-[#102E46]/60">
                  This is your own role: you can rename it, while another admin manages its 2FA and
                  permissions.
                </p>
              )}

              <div className="grid md:grid-cols-2 gap-4">
                {groupPermissions(catalog).map((g) => (
                  <fieldset
                    key={g.tab}
                    className="rounded-2xl border border-[#E6DDD0] bg-[#FAF7F2]/60 p-3.5"
                  >
                    <legend className="px-1.5 font-mono text-xs font-semibold text-[#9E7D4E]">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={permsLocked}
                          checked={g.items.every((p) => draft.permissions.includes(p.key))}
                          ref={(el) => {
                            if (el) {
                              el.indeterminate =
                                g.items.some((p) => draft.permissions.includes(p.key)) &&
                                !g.items.every((p) => draft.permissions.includes(p.key));
                            }
                          }}
                          onChange={() =>
                            setDraft((d) => ({
                              ...d,
                              permissions: toggleGroup(
                                d.permissions,
                                g.items.map((p) => p.key)
                              )
                            }))
                          }
                          aria-label={`All ${g.tab} permissions`}
                          className="accent-[#102E46]"
                        />
                        <span>{g.tab}</span>
                      </label>
                    </legend>
                    {g.items.map((p) => (
                      <label
                        key={p.key}
                        className="flex items-start gap-2.5 py-1.5 text-xs cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 accent-[#102E46]"
                          disabled={permsLocked}
                          checked={draft.permissions.includes(p.key)}
                          onChange={() => toggleKey(p.key)}
                        />
                        <span>
                          <span className="font-semibold text-[#102E46]">{p.label}</span>
                          <span className="block text-[#102E46]/60">{p.description}</span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                ))}
              </div>

              {!lockedRole && (
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={busy || !draft.name.trim()}
                    className={primary}
                    onClick={saveRole}
                  >
                    {draft.id ? 'Save role' : 'Create role'}
                  </button>
                  {draft.id && !ownRole && (
                    <button
                      type="button"
                      disabled={busy}
                      className={danger}
                      onClick={deleteRole}
                    >
                      Delete role
                    </button>
                  )}
                  <span className="text-xs text-[#102E46]/60">
                    Changes apply the next time each staff member loads the dashboard.
                  </span>
                </div>
              )}
              {error && <p className="text-xs font-semibold text-rose-700">{error}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
