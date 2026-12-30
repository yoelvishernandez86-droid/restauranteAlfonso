import assert from "node:assert/strict";
import { test } from "node:test";
import { harness, readyAtContact, defaultResponse } from "./publicApiFixtures.ts";

const carlos = { id: 8, full_name: "Carlos Pérez", mobile: "+34 600 123 456" };
const ana = { id: 9, full_name: "Ana García", mobile: "+34 611 222 333" };

test("precarga el perfil vigente al llegar al contacto y actualiza campos sin edición manual", async () => {
  const { flow } = harness();
  flow.syncCustomerContact(carlos);
  await readyAtContact(flow);
  flow.syncCustomerContact(carlos);
  assert.equal(flow.getSnapshot().wizard.draft.name, carlos.full_name);
  assert.equal(flow.getSnapshot().wizard.draft.phone, carlos.mobile);
  flow.syncCustomerContact({ ...carlos, full_name: "Carlos Actualizado", mobile: "+34 633 444 555" });
  assert.equal(flow.getSnapshot().wizard.draft.name, "Carlos Actualizado");
  assert.equal(flow.getSnapshot().wizard.draft.phone, "+34 633 444 555");
});

test("revalidar el mismo cliente conserva sus modificaciones manuales, también campos vacíos", async () => {
  const { flow } = harness(); await readyAtContact(flow); flow.syncCustomerContact(carlos);
  flow.dispatch({ type: "update-contact", field: "name", value: "María, contacto de esta reserva" });
  flow.dispatch({ type: "update-contact", field: "phone", value: "" });
  flow.syncCustomerContact({ ...carlos, full_name: "Carlos Actualizado", mobile: "+34 633 444 555" });
  assert.equal(flow.getSnapshot().wizard.draft.name, "María, contacto de esta reserva");
  assert.equal(flow.getSnapshot().wizard.draft.phone, "");
});

test("salir borra los contactos de la cuenta anterior y otra identidad recibe su propio perfil", async () => {
  const { flow } = harness(); await readyAtContact(flow); flow.syncCustomerContact(carlos);
  flow.dispatch({ type: "update-contact", field: "name", value: "Contacto privado de Carlos" });
  flow.dispatch({ type: "update-contact", field: "observations", value: "Observación privada" });
  const selection = flow.getSnapshot().wizard.draft;
  flow.syncCustomerContact(null);
  assert.deepEqual(flow.getSnapshot().wizard.draft, { ...selection, name: "", phone: "", observations: "" });
  flow.syncCustomerContact(ana);
  assert.equal(flow.getSnapshot().wizard.draft.name, ana.full_name);
  assert.equal(flow.getSnapshot().wizard.draft.phone, ana.mobile);
  flow.syncCustomerContact(carlos);
  assert.equal(flow.getSnapshot().wizard.draft.name, carlos.full_name);
  assert.equal(flow.getSnapshot().wizard.draft.phone, carlos.mobile);
});

test("cambiar de identidad antes del último paso limpia los datos sin cambiar la selección", async () => {
  const { flow } = harness(); await readyAtContact(flow); flow.syncCustomerContact(carlos);
  flow.dispatch({ type: "reconcile", step: 4, draft: flow.getSnapshot().wizard.draft });
  flow.syncCustomerContact(ana);
  assert.equal(flow.getSnapshot().wizard.draft.name, "");
  assert.equal(flow.getSnapshot().wizard.draft.phone, "");
  flow.dispatch({ type: "reconcile", step: 5, draft: flow.getSnapshot().wizard.draft });
  flow.syncCustomerContact(ana);
  assert.equal(flow.getSnapshot().wizard.draft.name, ana.full_name);
});

test("reiniciar permite autocompletar otra reserva del mismo cliente", async () => {
  const { flow } = harness(); await readyAtContact(flow); flow.syncCustomerContact(carlos);
  flow.dispatch({ type: "update-contact", field: "name", value: "Contacto de la reserva anterior" });
  flow.restart(); await readyAtContact(flow); flow.syncCustomerContact(carlos);
  assert.equal(flow.getSnapshot().wizard.draft.name, carlos.full_name);
});

test("el comprobante se conserva para el mismo cliente y se retira al cambiar de identidad", async () => {
  const { flow } = harness(); await readyAtContact(flow); flow.syncCustomerContact(carlos);
  await flow.submit();
  const receipt = flow.getSnapshot().confirmation;
  assert.ok(receipt);
  flow.syncCustomerContact({ ...carlos, full_name: "Carlos Actualizado" });
  assert.equal(flow.getSnapshot().confirmation, receipt);
  flow.syncCustomerContact(ana);
  assert.equal(flow.getSnapshot().confirmation, null);
  assert.equal(flow.getSnapshot().wizard.confirmationCode, null);
  assert.equal(flow.getSnapshot().submission, "idle");
  assert.equal(flow.getSnapshot().wizard.step, 1);
  assert.equal(flow.getSnapshot().wizard.draft.name, "");
  assert.equal(flow.getSnapshot().wizard.draft.phone, "");
});

test("cerrar sesión retira el comprobante del cliente anterior", async () => {
  const { flow } = harness(); await readyAtContact(flow); flow.syncCustomerContact(carlos);
  await flow.submit(); assert.ok(flow.getSnapshot().confirmation);
  flow.syncCustomerContact(null);
  assert.equal(flow.getSnapshot().confirmation, null);
  assert.equal(flow.getSnapshot().wizard.confirmationCode, null);
});

test("los cambios de sesión o perfil no alteran una confirmación incierta ni sus reintentos", async () => {
  const attempts: { body: unknown; key: string | null }[] = [];
  const { flow } = harness(call => {
    if (call.options.method === "POST") {
      attempts.push({ body: call.options.body, key: new Headers(call.options.headers).get("Idempotency-Key") });
      throw new Error("respuesta perdida");
    }
    return defaultResponse(call);
  });
  await readyAtContact(flow); flow.syncCustomerContact(carlos);
  await flow.submit(); assert.equal(flow.hasPending(), true);
  const before = flow.getSnapshot().wizard.draft;
  flow.syncCustomerContact(null); flow.syncCustomerContact(ana);
  flow.syncCustomerContact({ ...carlos, mobile: "+34 633 444 555" });
  assert.deepEqual(flow.getSnapshot().wizard.draft, before);
  await flow.submit(); assert.deepEqual(attempts[0], attempts[1]);
  assert.equal(flow.getSnapshot().submission, "uncertain");
});
