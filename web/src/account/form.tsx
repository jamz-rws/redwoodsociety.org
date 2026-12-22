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

export function validatePasswordConfirm(data: FormData): string | undefined {
  if (!data.has("confirmPassword")) return undefined;
  const password = String(data.get("password") ?? "");
  const confirm = String(data.get("confirmPassword") ?? "");
  return password === confirm ? undefined : "The passwords do not match.";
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
      <Field
        label={`Confirm ${label.toLowerCase()}`}
        name="confirmPassword"
        type={shown ? "text" : "password"}
        autoComplete="new-password"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={256}
      />
      <label className="check">
        <input type="checkbox" checked={shown} onChange={(e) => setShown(e.target.checked)} />
        Show passwords
      </label>
    </>
  );
}

/** `submit` gets the fields by name and may return a message to show. */
export function Form({
  action,
  submit,
  validate,
  children,
}: {
  action: string;
  submit: (field: (name: string) => string) => Promise<string | void>;
  validate?: (field: (name: string) => string) => string | undefined;
  children?: ReactNode;
}) {
  const { busy, error, done, run } = useAction();
  const [validationError, setValidationError] = useState<string>();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const getField = (name: string) => String(data.get(name) ?? "");
    const mismatch = validatePasswordConfirm(data);
    if (mismatch !== undefined) {
      setValidationError(mismatch);
      const confirm = form.elements.namedItem("confirmPassword");
      if (confirm instanceof HTMLInputElement) confirm.focus();
      return;
    }
    const invalid = validate?.(getField);
    if (invalid !== undefined) {
      setValidationError(invalid);
      return;
    }
    setValidationError(undefined);
    void run(() => submit(getField));
  };
  return (
    // POST, so a submit before the script loads can't put a password in the URL.
    <form
      className="form"
      method="post"
      onSubmit={onSubmit}
      onInput={validationError ? () => setValidationError(undefined) : undefined}
    >
      {children}
      <Notice error={validationError ?? error} done={validationError ? undefined : done} />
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
