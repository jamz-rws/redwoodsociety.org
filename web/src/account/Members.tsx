import { useId, useState } from "react";
import { areaForRole, can, roles, type Role } from "../../../src/access";
import { api, go, useAction, type Member } from "./api";
import { Field, Form, Notice } from "./form";
import { RolesGuide } from "./RolesGuide";

type Props = { me: Member; members: Member[]; reload: () => Promise<void> };

export function Members({ me, members, reload }: Props) {
  const manageable = roles.filter((role) => can(me, "write", { type: areaForRole(role) }));
  const canSetTitle = can(me, "write", { type: "profiles" });
  return (
    <>
      {manageable.length > 0 && <Invite roles={manageable} />}
      <RolesGuide currentRole={me.role} />
      <section>
        <h2>Everyone</h2>
        <ul className="members">
          {members.map((member) => (
            <li key={member.id}>
              <p>
                <strong>{member.displayName}</strong>
                {member.title !== "" && `, ${member.title}`}
                <span className="hint">
                  {member.username} · {member.role}
                </span>
              </p>
              {(manageable.includes(member.role) || canSetTitle) && (
                <Manage me={me} member={member} roles={manageable} reload={reload} />
              )}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

function Invite({ roles }: { roles: Role[] }) {
  const [url, setUrl] = useState<string>();
  return (
    <section>
      <h2>Invite someone</h2>
      <Form
        action="Make invite link"
        submit={async (field) => {
          setUrl(undefined);
          setUrl((await api.invite.mutate({ role: field("role") as Role })).url);
        }}
      >
        <RoleField roles={roles} />
      </Form>
      {url !== undefined && <OneTimeLink url={url} lasts="7 days" />}
    </section>
  );
}

function Manage({
  me,
  member,
  roles,
  reload,
}: Omit<Props, "members"> & { member: Member; roles: Role[] }) {
  const { busy, error, run } = useAction();
  const [url, setUrl] = useState<string>();
  const { id: userId, displayName } = member;
  const canManageAccount = roles.includes(member.role);
  const canSetTitle = can(me, "write", { type: "profiles" });
  const canRemove = can(me, "write", { type: "admin" });

  const reset = () =>
    run(async () => {
      setUrl(undefined);
      setUrl((await api.createReset.mutate({ userId })).url);
    });
  const remove = () => {
    if (!window.confirm(`Remove ${displayName}? This deletes the account.`)) return;
    void run(async () => {
      await api.removeMember.mutate({ userId });
      if (userId === me.id) go("/login/");
      else await reload();
    });
  };

  return (
    <details>
      <summary>Manage {displayName}</summary>
      {canManageAccount && (
        <Form
          action="Change role"
          submit={async (field) => {
            await api.setRole.mutate({ userId, role: field("role") as Role });
            await reload();
            return "Saved. A new role signs the person out.";
          }}
        >
          <RoleField roles={roles} selected={member.role} />
        </Form>
      )}
      {canSetTitle && (
        <Form
          action="Save title"
          submit={async (field) => {
            await api.setTitle.mutate({ userId, title: field("title") });
            await reload();
            return "Saved.";
          }}
        >
          <Field
            label="Title"
            name="title"
            required={false}
            maxLength={80}
            defaultValue={member.title}
            hint="Shown beside the name. It doesn't change what they can do."
          />
        </Form>
      )}
      {(canManageAccount || canRemove) && (
        <div className="actions">
          {canManageAccount && (
            <button className="button" aria-disabled={busy} onClick={() => void reset()}>
              Make password reset link
            </button>
          )}
          {canRemove && (
            <button className="button" aria-disabled={busy} onClick={remove}>
              Remove account
            </button>
          )}
        </div>
      )}
      <Notice error={error} />
      {url !== undefined && <OneTimeLink url={url} lasts="1 day" />}
    </details>
  );
}

function RoleField({ roles, selected }: { roles: Role[]; selected?: Role }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>Role</label>
      <select id={id} name="role" defaultValue={selected}>
        {roles.map((role) => (
          <option key={role}>{role}</option>
        ))}
      </select>
    </div>
  );
}

function OneTimeLink({ url, lasts }: { url: string; lasts: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(url).then(
      () => setCopied(true),
      () => setCopied(false)
    );
  return (
    <div className="form">
      <Field
        label="Link"
        name="link"
        readOnly
        value={url}
        onFocus={(e) => e.target.select()}
        hint={`Send it privately. It works once, for ${lasts}, and is not shown again.`}
      />
      <button type="button" className="button" onClick={() => void copy()}>
        Copy link
      </button>
      <Notice done={copied ? "Copied." : undefined} />
    </div>
  );
}
