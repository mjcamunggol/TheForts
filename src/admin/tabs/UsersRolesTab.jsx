import { useState, useEffect, useCallback } from 'react';
import Req from '../../components/Req.jsx';
import { Lock } from 'lucide-react';
import { api } from '../../api/client.js';
import { groupPermissions, toggleGroup, errorText } from '../lib/portal.js';

const card = 'bg-white rounded-3xl border border-[#E6DBC8] overflow-hidden shadow-2xs';
const field = 'mt-1 w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-normal';
const primary = 'px-4 py-2.5 rounded-xl bg-[#0B3553] text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50';
const small = 'px-2.5 py-1.5 rounded-lg font-bold cursor-pointer disabled:opacity-50';
const danger = `${small} bg-rose-50 text-rose-700 border border-rose-200`;
const plain = `${small} bg-slate-100 text-slate-700`;
const pill = (on) => `inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${on ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'}`;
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
  const [panel, setPanel] = useState(null); // {kind:'add'|'edit'|'reset'|'history', ...}
  const [draft, setDraft] = useState(null); // null: no role picked, the editor stays collapsed

  const fail = useCallback((res) => {
    if (res.status === 401) onSignedOut(true);
    else setError(errorText(res));
  }, [onSignedOut]);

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
    return () => { live = false; };
  }, [canUsers, canRoles, reload, fail]);

  // Runs one data-changing request; returns true on success. Ignored while another is in flight.
  const act = async (path, method, body, done) => {
    if (busy) return false;
    setBusy(true);
    setError('');
    const res = await api(path, { method, body });
    setBusy(false);
    if (!res.ok) { fail(res); return false; }
    if (done) flash(done);
    setReload((n) => n + 1);
    return res.data || true;
  };

  const roleById = (id) => roles.find((r) => r.id === id);
  const locked = (u) => (roleById(u.role.id)?.isSystem ?? false) && !session.role.isSystem;
  // Only Admin-role users may see/assign the system role.
  const assignable = roles.filter((r) => !r.isSystem || session.role.isSystem);

  const submitPanel = async (e) => {
    e.preventDefault();
    const f = panel;
    let ok;
    if (f.kind === 'add') {
      ok = await act('/users', 'POST', { username: f.username, displayName: f.displayName, email: f.email, roleId: Number(f.roleId), password: f.password, requireChange: true }, 'Staff account created.');
    } else if (f.kind === 'edit') {
      ok = await act(`/users/${f.id}`, 'PATCH', { displayName: f.displayName, email: f.email, ...(f.roleId && f.roleId !== f.origRoleId ? { roleId: Number(f.roleId) } : {}) }, 'Account updated.');
    } else {
      ok = await act(`/users/${f.id}/reset-password`, 'POST', { password: f.password, requireChange: f.requireChange }, 'Password reset. They were signed out everywhere.');
    }
    if (ok) setPanel(null); // closing drops the typed password from state
  };

  const openHistory = async (u, page = 1) => {
    if (busy) return;
    setBusy(true);
    const res = await api(`/users/${u.id}/logins?page=${page}`);
    setBusy(false);
    if (!res.ok) return fail(res);
    setError('');
    setPanel({ kind: 'history', user: u, ...res.data });
  };

  const pickRole = (r) => setDraft(r ? { ...r } : EMPTY_ROLE);
  const toggleKey = (key) => setDraft((d) => ({
    ...d, permissions: d.permissions.includes(key) ? d.permissions.filter((k) => k !== key) : [...d.permissions, key]
  }));
  const saveRole = async () => {
    // Your own role can only be renamed (the server enforces this too).
    const body = ownRole ? { name: draft.name } : { name: draft.name, requires2fa: draft.requires2fa, permissions: draft.permissions };
    if (draft.id) await act(`/roles/${draft.id}`, 'PATCH', body, 'Role saved.');
    else {
      const made = await act('/roles', 'POST', body, 'Role created.');
      if (made) setDraft((d) => ({ ...d, id: made.id, userCount: 0 })); // stay open on the new role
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
      {error && <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-bold">{error}</div>}

      {canUsers && (
        <div className={card}>
          <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-brand-serif font-bold text-[#0B3553]">Staff accounts</h2>
              <p className="text-xs text-slate-500">You set each person's username and password. They can change the password after signing in.</p>
            </div>
            {canRoles && (
              <button type="button" disabled={busy} className={primary}
                onClick={() => setPanel({ kind: 'add', username: '', displayName: '', email: '', roleId: '', password: '' })}>+ Add staff</button>
            )}
          </div>

          {panel && (
            <form onSubmit={submitPanel} className="p-5 sm:p-6 border-b border-slate-100 bg-[#FAF8F5] grid sm:grid-cols-2 gap-3 text-xs font-bold text-slate-600">
              {panel.kind === 'history' ? (
                <div className="sm:col-span-2">
                  <p className="text-sm text-[#0B3553] mb-2">Sign-in history for {panel.user.username} ({panel.total} events)</p>
                  <ul className="font-normal space-y-1">
                    {panel.items.map((h, i) => <li key={i}>{fmt(h.createdAt)} · {h.event}{h.ip ? ` · ${h.ip}` : ''}</li>)}
                    {!panel.items.length && <li>No events yet.</li>}
                  </ul>
                  <div className="mt-3 flex gap-2">
                    <button type="button" disabled={busy || panel.page <= 1} className={plain} onClick={() => openHistory(panel.user, panel.page - 1)}>Newer</button>
                    <button type="button" disabled={busy || panel.page * panel.pageSize >= panel.total} className={plain} onClick={() => openHistory(panel.user, panel.page + 1)}>Older</button>
                    <button type="button" className={plain} onClick={() => setPanel(null)}>Close</button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="sm:col-span-2 text-sm text-[#0B3553]">
                    {panel.kind === 'add' ? 'Add staff' : panel.kind === 'edit' ? `Edit ${panel.username}` : `Reset password for ${panel.username}`}
                  </p>
                  {panel.kind === 'add' && (
                    <label>Username<Req /><input required className={field} value={panel.username} onChange={(e) => setP({ username: e.target.value })} /></label>
                  )}
                  {panel.kind !== 'reset' && (
                    <>
                      <label>Display name<Req /><input required className={field} value={panel.displayName} onChange={(e) => setP({ displayName: e.target.value })} /></label>
                      <label>Email<input type="email" className={field} value={panel.email} onChange={(e) => setP({ email: e.target.value })} /></label>
                      {canUsers && (
                        <label>Role<Req />
                          <select required className={field} value={panel.roleId} onChange={(e) => setP({ roleId: e.target.value })}>
                            <option value="">Choose a role</option>
                            {assignable.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                          </select>
                        </label>
                      )}
                    </>
                  )}
                  {panel.kind !== 'edit' && (
                    <label>{panel.kind === 'add' ? 'Starting password' : 'New password'}<Req />
                      <input required type="password" autoComplete="new-password" minLength={10} className={field} value={panel.password} onChange={(e) => setP({ password: e.target.value })} />
                      <span className="font-normal text-slate-500">At least 10 characters, not containing the username.</span>
                    </label>
                  )}
                  {panel.kind === 'reset' && (
                    <label className="flex items-center gap-2 self-end">
                      <input type="checkbox" checked={panel.requireChange} onChange={(e) => setP({ requireChange: e.target.checked })} />
                      Must change it at next sign-in
                    </label>
                  )}
                  <div className="sm:col-span-2 flex gap-2">
                    <button type="submit" disabled={busy} className={primary}>Save</button>
                    <button type="button" className={plain} onClick={() => setPanel(null)}>Cancel</button>
                  </div>
                </>
              )}
            </form>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F5EFE6] text-[#0B3553] uppercase font-extrabold">
                <tr>
                  <th className="py-3 px-4">Name</th><th className="py-3 px-4">Username</th><th className="py-3 px-4">Email</th>
                  <th className="py-3 px-4">Role</th><th className="py-3 px-4">Last sign-in</th><th className="py-3 px-4">Status</th><th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => {
                  const sys = roleById(u.role.id)?.isSystem;
                  return (
                    <tr key={u.id} className="hover:bg-[#FAF8F5]">
                      <td className="py-3.5 px-4 font-bold text-slate-800">{u.displayName}</td>
                      <td className="py-3.5 px-4 font-mono">{u.username}</td>
                      <td className="py-3.5 px-4 text-slate-500">{u.email || '—'}</td>
                      <td className="py-3.5 px-4 font-semibold text-[#0B3553]">{sys ? 'Resort owner' : u.role.name}</td>
                      <td className="py-3.5 px-4">{fmt(u.lastLoginAt)}</td>
                      <td className="py-3.5 px-4"><span className={pill(u.isActive)}>{u.isActive ? 'Active' : 'Turned off'}</span></td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-1">
                        {locked(u) ? (
                          <span className="inline-flex items-center gap-1 text-slate-500 font-semibold"><Lock className="w-3.5 h-3.5" />Locked account</span>
                        ) : (
                          <>
                            <button type="button" disabled={busy} className={plain}
                              onClick={() => setPanel({ kind: 'edit', id: u.id, username: u.username, displayName: u.displayName, email: u.email || '', roleId: String(u.role.id), origRoleId: String(u.role.id) })}>Edit</button>
                            <button type="button" disabled={busy} className={plain}
                              onClick={() => setPanel({ kind: 'reset', id: u.id, username: u.username, password: '', requireChange: true })}>Reset password</button>
                            {u.id !== session.user.id && (
                              <button type="button" disabled={busy} className={u.isActive ? danger : plain}
                                onClick={() => act(`/users/${u.id}`, 'PATCH', { isActive: !u.isActive }, u.isActive ? 'Account turned off.' : 'Account turned on.')}>{u.isActive ? 'Turn off' : 'Turn on'}</button>
                            )}
                            <button type="button" disabled={busy} className={plain}
                              onClick={() => act(`/users/${u.id}/revoke-sessions`, 'POST', undefined, 'Signed out everywhere.')}>Sign out everywhere</button>
                            <button type="button" disabled={busy} className={plain} onClick={() => openHistory(u)}>History</button>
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
          <div className="p-5 sm:p-6 border-b border-slate-100">
            <h2 className="text-xl font-brand-serif font-bold text-[#0B3553]">Roles</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {roles.map((r) => (
                <button key={r.id} type="button" onClick={() => pickRole(r)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1.5 ${draft?.id === r.id ? 'bg-[#0B3553] text-white' : 'bg-slate-100 text-slate-700'}`}>
                  {r.isSystem && <Lock className="w-3 h-3" />}{r.name}
                  <span className="font-normal opacity-70">{r.isSystem ? "can't be changed" : `${r.userCount} user${r.userCount === 1 ? '' : 's'}`}</span>
                </button>
              ))}
              <button type="button" onClick={() => pickRole(null)} className={`${primary} !py-2`}>+ New role</button>
            </div>
            {!draft && <p className="mt-3 text-xs text-slate-500">Pick a role to see its permissions, or add a new one.</p>}
          </div>

          {draft && (
          <div className="p-5 sm:p-6 space-y-4">
            <label className="block text-xs font-bold text-slate-600">Role name<Req />
              <input disabled={lockedRole} className={field} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </label>
            <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
              <input type="checkbox" disabled={permsLocked} checked={lockedRole || draft.requires2fa} onChange={(e) => setDraft({ ...draft, requires2fa: e.target.checked })} />
              Ask for an email code at sign-in (2FA)
            </label>
            {lockedRole && <p className="text-xs text-slate-500">Admin is locked: it can do everything and always uses 2FA.</p>}
            {ownRole && <p className="text-xs text-slate-500">This is your own role: you can rename it, but another admin must change its 2FA and permissions.</p>}

            <div className="grid md:grid-cols-2 gap-4">
              {groupPermissions(catalog).map((g) => (
                <fieldset key={g.tab} className="rounded-2xl border border-slate-100 p-3">
                  <legend className="px-1 text-[11px] uppercase font-extrabold text-[#0B3553]">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={permsLocked}
                        checked={g.items.every((p) => draft.permissions.includes(p.key))}
                        ref={(el) => { if (el) el.indeterminate = g.items.some((p) => draft.permissions.includes(p.key)) && !g.items.every((p) => draft.permissions.includes(p.key)); }}
                        onChange={() => setDraft((d) => ({ ...d, permissions: toggleGroup(d.permissions, g.items.map((p) => p.key)) }))}
                        aria-label={`All ${g.tab} permissions`}
                      />
                      {g.tab}
                    </label>
                  </legend>
                  {g.items.map((p) => (
                    <label key={p.key} className="flex items-start gap-2 py-1 text-xs">
                      <input type="checkbox" className="mt-0.5" disabled={permsLocked} checked={draft.permissions.includes(p.key)} onChange={() => toggleKey(p.key)} />
                      <span><span className="font-bold text-slate-800">{p.label}</span><span className="block text-slate-500">{p.description}</span></span>
                    </label>
                  ))}
                </fieldset>
              ))}
            </div>

            {!lockedRole && (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" disabled={busy || !draft.name.trim()} className={primary} onClick={saveRole}>{draft.id ? 'Save role' : 'Create role'}</button>
                {draft.id && !ownRole && <button type="button" disabled={busy} className={danger} onClick={deleteRole}>Delete role</button>}
                <span className="text-xs text-slate-500">Changes apply the next time each person loads the dashboard. Tabs follow these boxes.</span>
              </div>
            )}
            {error && <p className="text-xs font-bold text-rose-700">{error}</p>}
          </div>
          )}
        </div>
      )}
    </div>
  );
}
