import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TempoApiError, unwrap, type Schemas } from "@tempo/api-client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useApi } from "../../api/ApiProvider";
import { errorMessage, hasCode } from "../../api/errors";
import { Banner, Button, Card, Field, Input, useToast } from "../../shared/design-system";
import { displayPhone } from "../../shared/utilities/phones";
import { useStudio } from "../console/studio";
import styles from "./settings.module.css";

type Contact = Schemas["StudioContact"];
type Key = keyof Contact;

const empty: Contact = { phone: null, whatsapp: null, email: null, address: null };

/** What the form shows for the stored contact: phones as people here read and dial them. */
const shown = (contact: Contact): Record<Key, string> => ({
  phone: contact.phone ? displayPhone(contact.phone) : "",
  whatsapp: contact.whatsapp ? displayPhone(contact.whatsapp) : "",
  email: contact.email ?? "",
  address: contact.address ?? "",
});

/** The API checks the values (libphonenumber, docs/43 section 3) and names the first field at fault in the code. */
const invalid: Record<Key, string> = {
  phone: "מספר הטלפון לא תקין. כתבו אותו עם הקידומת, למשל 03-123-4567.",
  whatsapp: "צריך מספר נייד תקין, למשל 050-123-4567.",
  email: "כתובת המייל לא תקינה.",
  address: "צריך לכתוב כתובת בשורה אחת, עד 200 תווים.",
};

const fields: { key: Key; label: string; maxLength: number; type: "tel" | "email" | "text"; help?: string }[] = [
  { key: "phone", label: "טלפון", maxLength: 32, type: "tel" },
  {
    key: "whatsapp",
    label: "וואטסאפ",
    maxLength: 32,
    type: "tel",
    help: "מספר נייד. המתאמנים יכולים לפתוח איתו שיחה.",
  },
  { key: "email", label: "מייל", maxLength: 254, type: "email" },
  { key: "address", label: "כתובת", maxLength: 200, type: "text", help: "רחוב, מספר ועיר." },
];

/** Settings, "יצירת קשר" (docs/43 section 3, N-5): how members reach the studio, shown in their profile. */
export function ContactCard({ organization }: { organization: Schemas["Organization"] }) {
  const contact = organization.contact ?? empty;
  return (
    <Card as="section" aria-labelledby="studio-contact">
      <h2 id="studio-contact">יצירת קשר</h2>
      <p className="tp-caption">
        הפרטים מופיעים למתאמנים שלכם באפליקציה, בעמוד הפרופיל. שדה ריק לא מופיע. בעמוד הציבורי הם לא מוצגים.
      </p>
      {/* Keyed by its own values: after a save it starts again from what the API stored, and a save of the studio's
          other details, which changes the version, leaves what is typed here alone. */}
      <ContactForm key={JSON.stringify(contact)} organization={organization} contact={contact} />
    </Card>
  );
}

function ContactForm({ organization, contact }: { organization: Schemas["Organization"]; contact: Contact }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const toast = useToast();
  const editable = useStudio().can("organization.settings.manage");
  const saved = shown(contact);
  const [values, setValues] = useState(saved);

  const save = useMutation({
    mutationKey: [organization.id, "settings.updateContact"],
    mutationFn: (body: Schemas["UpdateOrganizationRequest"]) =>
      unwrap(
        api.PATCH("/api/v1/organizations/{organizationId}", {
          params: { path: { organizationId: organization.id }, header: { "If-Match": organization.version } },
          body,
        }),
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(["studio", organization.id, "organization"], updated);
      toast.show({ tone: "success", icon: "check", message: "פרטי הקשר נשמרו" });
    },
    onError: (error) => {
      if (!hasCode(error, "concurrency.conflict")) return;
      // The studio changed meanwhile: read it again, so the next save goes on top of it. A toast, since this form
      // starts over when it was the contact that changed.
      void queryClient.invalidateQueries({ queryKey: ["studio", organization.id, "organization"] });
      toast.show({ tone: "danger", message: "מישהו אחר שינה את הפרטים בינתיים. בדקו אותם ושמרו שוב." });
    },
  });

  const wrong = fields.find(
    ({ key }) => save.error instanceof TempoApiError && save.error.code === `contact.${key}.invalid`,
  )?.key;
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (wrong) form.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
  }, [wrong, save.error]);
  const changed = fields.some(({ key }) => values[key].trim() !== saved[key]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!changed) return;
    // The contact is replaced whole; an empty field is cleared with null.
    const value = (key: Key) => values[key].trim() || null;
    save.mutate({
      contact: { phone: value("phone"), whatsapp: value("whatsapp"), email: value("email"), address: value("address") },
    });
  };

  return (
    <form ref={form} className={`tp-stack ${styles.contactForm}`} onSubmit={submit} noValidate>
      {fields.map(({ key, label, maxLength, type, help }) => (
        <Field key={key} label={label} help={help} error={wrong === key ? invalid[key] : undefined}>
          <Input
            type={type}
            dir={type === "text" ? undefined : "ltr"}
            value={values[key]}
            maxLength={maxLength}
            readOnly={!editable}
            onChange={(event) => {
              const text = event.target.value;
              setValues((current) => ({ ...current, [key]: text }));
              if (wrong === key) save.reset();
            }}
          />
        </Field>
      ))}
      {save.isError && !wrong && !hasCode(save.error, "concurrency.conflict") && (
        <Banner tone="danger" icon="info">
          {errorMessage(save.error, "לא הצלחנו לשמור. נסו שוב.")}
        </Banner>
      )}
      {editable && (
        <div>
          <Button type="submit" loading={save.isPending} disabled={!changed}>
            שמירה
          </Button>
        </div>
      )}
    </form>
  );
}
