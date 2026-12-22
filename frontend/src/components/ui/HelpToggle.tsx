import { CircleHelp } from "lucide-react";
import { Button } from "./Button";

/** Switches a quick form to its guided layout and back. */
export function HelpToggle({ guided, onChange }: { guided: boolean; onChange: (guided: boolean) => void }) {
  return <Button type="button" variant="outline" aria-pressed={guided} onClick={() => onChange(!guided)}>
    <CircleHelp size={16} aria-hidden="true" />{guided ? "Ocultar ayuda" : "Ayuda"}
  </Button>;
}
