import { useId, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { useAction } from "./api";

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  name: string;
  hint?: string;
};

export function Field({ label, hint, ...input }: FieldProps) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        required
        {...input}
        id={id}
        aria-describedby={hint === undefined ? undefined : `${id}-hint`}
      />
      {hint !== undefined && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
    </div>
  );
}

export function UsernameField(props: Partial<FieldProps>) {
  return (
    <Field
      label="Username"
      name="username"
      autoComplete="username"
      autoCapitalize="none"
      spellCheck={false}
      {...props}
    />
  );
}

export function NewPasswordField({ label = "Password" }: { label?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <>
      <Field
        label={label}
        name="password"
        type={shown ? "text" : "password"}
        autoComplete="new-password"
        autoCapitalize="none"
        spellCheck={false}
        minLength={15}
        maxLength={256}
        hint="At least 15 characters. A few random words work well."
      />
      <label className="check">
        <input type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} />
        Show password
      </label>
    </>
  );
}

/** `submit` gets the fields by name and may return a message to show. */
export function Form({
  action,
  submit,
  children,
}: {
  action: string;
  submit: (field: (name: string) => string) => Promise<string | void>;
  children?: ReactNode;
}) {
  const { busy, error, done, run } = useAction();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(() => submit((name) => String(data.get(name) ?? "")));
  };
  return (
    // POST, so a submit before the script loads can't put a password in the URL.
    <form className="form" method="post" onSubmit={onSubmit}>
      {children}
      <Notice error={error} done={done} />
      <button className="button primary" aria-disabled={busy}>
        {busy ? `${action}…` : action}
      </button>
    </form>
  );
}

export function Notice({ error, done }: { error?: string; done?: string }) {
  return (
    <>
      <div role="alert">{error !== undefined && <p className="error">{error}</p>}</div>
      <div role="status">{done !== undefined && <p>{done}</p>}</div>
    </>
  );
}
