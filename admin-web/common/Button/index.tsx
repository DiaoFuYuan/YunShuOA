import type { ButtonHTMLAttributes, ReactNode } from "react";
import { classNames } from "../../utils/className";

type ButtonVariant = "primary" | "secondary" | "ghost" | "icon";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  icon?: ReactNode;
};

export function Button({ children, className, icon, variant = "secondary", ...props }: ButtonProps) {
  return (
    <button className={classNames("ui-button", `ui-button--${variant}`, className)} type="button" {...props}>
      {icon ? <span className="ui-button__icon">{icon}</span> : null}
      {children ? <span>{children}</span> : null}
    </button>
  );
}
