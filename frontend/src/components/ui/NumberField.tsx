import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Input } from "./Input";

export interface NumberFieldProps extends Omit<React.ComponentPropsWithoutRef<typeof Input>, "type" | "value" | "defaultValue" | "onChange" | "min" | "max" | "step"> {
  value: number | null;
  onValueChange: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
}

function parseValue(raw: string, integer: boolean) {
  if (!(integer ? /^[+-]?\d+$/ : /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/).test(raw)) return null;
  const value = Number(raw);
  return Number.isFinite(value) && (!integer || Number.isSafeInteger(value)) ? value : null;
}

/** Keep incomplete edits (including an empty field) until the caller supplies a new value. */
export const NumberField = forwardRef<HTMLInputElement, NumberFieldProps>(
  ({ value, onValueChange, integer = true, min, max, step, ...props }, ref) => {
    const input = useRef<HTMLInputElement>(null);
    useImperativeHandle(ref, () => input.current!);
    const [draft, setDraft] = useState({ value, raw: value === null ? "" : String(value) });
    if (!Object.is(value, draft.value)) setDraft({ value, raw: value === null ? "" : String(value) });
    const raw = Object.is(value, draft.value) ? draft.raw : value === null ? "" : String(value);
    useEffect(() => {
      const parsed = parseValue(raw, integer);
      const increment = step ?? (integer ? 1 : undefined);
      let message = "";
      if (raw && parsed === null) message = integer ? "Introduce un número entero válido." : "Introduce un número válido.";
      else if (parsed !== null) {
        if (min !== undefined && parsed < min) message = `El valor mínimo es ${min}.`;
        else if (max !== undefined && parsed > max) message = `El valor máximo es ${max}.`;
        else if (increment !== undefined && increment > 0) {
          const steps = (parsed - (min ?? 0)) / increment;
          if (Math.abs(steps - Math.round(steps)) > 1e-8) message = `Usa incrementos de ${increment}.`;
        }
      }
      input.current?.setCustomValidity(message);
    }, [raw, integer, min, max, step]);
    return <Input {...props} ref={input} type="text" inputMode={integer ? "numeric" : "decimal"}
      min={min} max={max} step={step ?? (integer ? 1 : "any")} value={raw}
      onChange={event => {
        const nextRaw = event.currentTarget.value;
        const nextValue = parseValue(nextRaw, integer);
        setDraft({ value: nextValue, raw: nextRaw });
        onValueChange(nextValue);
      }} />;
  },
);
NumberField.displayName = "NumberField";
