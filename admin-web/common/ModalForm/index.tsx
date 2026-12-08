import type { FormEvent, ReactNode } from "react";
import { classNames } from "../../utils/className";

type ModalFormProps = {
  children: ReactNode;
  className?: string;
  onSubmit: () => void;
};

type ModalFormSectionProps = {
  children: ReactNode;
  title: string;
};

type ModalFormFieldProps = {
  disabled?: boolean;
  error?: string | null;
  hint?: string;
  icon?: "user" | "nickname" | "realname" | "gender" | "department" | "post" | "work" | "role" | "phone" | "email" | "password" | "status" | "order";
  inputType?: "text" | "password" | "tel" | "email";
  label: string;
  onBlur?: () => void;
  onChange: (value: string) => void;
  options?: string[];
  placeholder?: string;
  required?: boolean;
  textarea?: boolean;
  type?: "text" | "select";
  value: string;
  wide?: boolean;
};

type ModalAttachmentPathFieldProps = {
  icon: "document" | "image" | "video";
  label: string;
  onChange: (value: string) => void;
  value: string;
};

export function ModalForm({ children, className, onSubmit }: ModalFormProps) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit();
  }

  return (
    <form className={classNames("modal-form", className)} onSubmit={handleSubmit}>
      {children}
    </form>
  );
}

export function ModalFormSection({ children, title }: ModalFormSectionProps) {
  return (
    <section className="modal-form-section">
      <h3>{title}</h3>
      <div className="modal-form__grid">{children}</div>
    </section>
  );
}

export function ModalFormField({
  disabled = false,
  error,
  hint,
  icon,
  inputType = "text",
  label,
  onBlur,
  onChange,
  options = [],
  placeholder,
  required = false,
  textarea = false,
  type = "text",
  value,
  wide = false,
}: ModalFormFieldProps) {
  return (
    <label className={classNames("modal-form__field", wide && "is-wide", error && "has-error")}>
      <span className="modal-form__field-label">
        {icon && <ModalFieldIcon type={icon} />}
        {label}
        {required && <span className="modal-form__field-required">*</span>}
      </span>
      {type === "select" ? (
        <select disabled={disabled} required={required} value={value} onChange={(event) => onChange(event.target.value)}>
          {options.map((option) => (
            <option key={option} value={option}>{option}</option>
          ))}
        </select>
      ) : textarea ? (
        <textarea disabled={disabled} onBlur={onBlur} placeholder={placeholder} required={required} value={value} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input disabled={disabled} onBlur={onBlur} placeholder={placeholder} required={required} type={inputType} value={value} onChange={(event) => onChange(event.target.value)} />
      )}
      {hint && <small className="modal-form__field-hint">{hint}</small>}
      {error && <small className="modal-form__field-error" role="alert">{error}</small>}
    </label>
  );
}

export function ModalAttachmentPathField({
  icon,
  label,
  onChange,
  value,
}: ModalAttachmentPathFieldProps) {
  return (
    <label className="modal-form__field modal-form__field--attachment is-wide">
      <span>{label}</span>
      <div className="modal-form-attachment-input">
        <span className={`modal-form-attachment-input__icon is-${icon}`}>
          {icon === "video" ? "MP4" : icon === "image" ? "IMG" : "DOC"}
        </span>
        <input value={value} onChange={(event) => onChange(event.target.value)} />
      </div>
    </label>
  );
}

export function ModalFormFooter({ children }: { children: ReactNode }) {
  return <div className="modal-form__footer">{children}</div>;
}

export function ModalFieldIcon({ type }: { type: string }) {
  const icons: Record<string, JSX.Element> = {
    user: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="12" cy="7" r="4" />
      </svg>
    ),
    nickname: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="12" cy="7" r="4" />
      </svg>
    ),
    realname: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <circle cx="9" cy="10" r="2" />
        <path d="M15 8h2" />
        <path d="M15 12h2" />
        <path d="M7 16h10" />
      </svg>
    ),
    gender: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="10" cy="14" r="5" />
        <path d="M10 9V4" />
        <path d="M7.5 6.5L10 4l2.5 2.5" />
        <path d="M19 5l-4.5 4.5" />
        <path d="M19 5h-4" />
        <path d="M19 5v4" />
      </svg>
    ),
    order: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 4h6a1 1 0 0 1 1 1v1H8V5a1 1 0 0 1 1-1z" />
        <path d="M16 6h2a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2" />
        <path d="M8 12h8" />
        <path d="M8 16h5" />
      </svg>
    ),
    department: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 21h18" />
        <path d="M5 21V7l8-4v18" />
        <path d="M19 21V11l-6-4" />
        <path d="M9 9h.01" />
        <path d="M9 13h.01" />
        <path d="M9 17h.01" />
      </svg>
    ),
    post: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="7" width="20" height="14" rx="2" />
        <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" />
        <path d="M12 12v.01" />
      </svg>
    ),
    work: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
        <rect x="8" y="2" width="8" height="4" rx="1" />
      </svg>
    ),
    role: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      </svg>
    ),
    phone: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
      </svg>
    ),
    email: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="4" width="20" height="16" rx="2" />
        <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
      </svg>
    ),
    password: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="11" width="18" height="11" rx="2" />
        <path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
    ),
    status: (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <path d="M8 14s1.5 2 4 2 4-2 4-2" />
        <line x1="9" y1="9" x2="9.01" y2="9" />
        <line x1="15" y1="9" x2="15.01" y2="9" />
      </svg>
    ),
  };

  return <span className="modal-form__field-icon">{icons[type] || null}</span>;
}
