import { Field, TextArea, fieldLabel } from "@/components/form";
import { textInput } from "@/components/ui";

/** How many and who: shared by the add and change booking forms. */
export function BookingFields({
  holes,
  maxPlayers,
  defaults,
}: {
  /** The holes a tee time allows. */
  holes: "18" | "9" | "either";
  maxPlayers: number;
  defaults?: {
    holes?: number;
    players?: number;
    name?: string | null;
    otherNames?: string | null;
    phone?: string | null;
    email?: string | null;
    notes?: string | null;
  };
}) {
  const holesChoice = holes === "either" ? [18, 9] : [Number(holes)];
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label htmlFor="f-holes" className={fieldLabel}>
            Holes
          </label>
          <select
            id="f-holes"
            name="holes"
            defaultValue={String(defaults?.holes ?? holesChoice[0])}
            className={textInput}
          >
            {holesChoice.map((h) => (
              <option key={h} value={h}>
                {h} holes
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="f-players" className={fieldLabel}>
            Players
          </label>
          <select
            id="f-players"
            name="players"
            defaultValue={String(defaults?.players ?? Math.min(maxPlayers, 4))}
            className={textInput}
          >
            {Array.from({ length: maxPlayers }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
      </div>
      <Field
        label="Name"
        name="name"
        required
        maxLength={80}
        autoComplete="off"
        defaultValue={defaults?.name}
      />
      <Field
        label="Others in the group"
        name="otherNames"
        maxLength={300}
        autoComplete="off"
        hint="For the start sheet."
        defaultValue={defaults?.otherNames}
      />
      <Field
        label="Phone"
        name="phone"
        type="tel"
        maxLength={30}
        autoComplete="off"
        defaultValue={defaults?.phone}
      />
      <Field
        label="Email"
        name="email"
        type="email"
        maxLength={200}
        autoComplete="off"
        defaultValue={defaults?.email}
      />
      <TextArea
        label="Notes"
        name="notes"
        maxLength={500}
        rows={2}
        hint="Cart hire, a member's number, anything the starter should know."
        defaultValue={defaults?.notes}
      />
    </div>
  );
}
