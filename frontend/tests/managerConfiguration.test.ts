import { test } from "node:test";
import assert from "node:assert/strict";
import { APIClient } from "../src/services/api.ts";
import { ManagerConfigurationAPI, decodeConfigurationState, decodeConfigurationValidation, decodeConfigurationVersion } from "../src/services/manager-configuration-api.ts";
import { ManagerConfigurationFlow } from "../src/services/managerConfigurationFlow.ts";
import { formatRules, parseRules } from "../src/services/configurationForms.ts";
import { activatedVersion, configurationVersion, managerConfiguration, pendingVersion } from "./managerConfigurationFixtures.ts";
import { failure, json } from "./publicApiFixtures.ts";

function client(handler: (path: string, options: RequestInit) => Response | Promise<Response>) {
  return new ManagerConfigurationAPI(new APIClient((async (input, options) => handler(String(input), options!)) as typeof fetch));
}
test("preparar, validar y activar utilizan API privada, cookies y CSRF con la versión esperada", async () => {
  const calls: { path: string; options: RequestInit }[] = [];
  const api = client((path, options) => { calls.push({ path, options }); return path.endsWith("validate/")
    ? json({ version_id: 2, active_version_id: 1, compatible: true, conflicts: [], checked_at: "2030-06-15T09:00:00Z" }, 201)
    : json(pendingVersion, 201); });
  await api.prepare(managerConfiguration, 1, "private-csrf");
  await api.validate(2, 1, "private-csrf");
  await api.activate(2, JSON.stringify({ expected_active_version_id: 1, confirmed: true, reason: "Motivo" }), "private-csrf");
  assert.deepEqual(calls.map(c => c.path), ["/api/v1/manager/configurations/", "/api/v1/manager/configurations/2/validate/", "/api/v1/manager/configurations/2/activate/"]);
  for (const { options } of calls) { assert.equal(options.credentials, "same-origin"); assert.equal((options.headers as Record<string, string>)["X-CSRFToken"], "private-csrf"); }
  assert.deepEqual(JSON.parse(calls[0].options.body as string), { configuration: managerConfiguration, expected_active_version_id: 1 });
});
test("leer estado e histórico y preparar cambios nunca activan automáticamente", async () => {
  const paths: string[] = [];
  const api = client((path, options) => { paths.push(path); return options.method === "POST" ? json(pendingVersion, 201)
    : path.includes("history") ? json({ versions: [pendingVersion, configurationVersion()], page: 1, has_more: false })
    : json({ active: configurationVersion(), table_identities: managerConfiguration.tables.map(t => ({ engine_id: t.id, number: t.number })) }); });
  await api.state(); await api.history(); await api.prepare(managerConfiguration, 1, "csrf");
  assert.equal(paths.some(path => path.includes("activate")), false);
});
test("los contratos rechazan configuraciones y resultados de validación incompletos", () => {
  assert.throws(() => decodeConfigurationVersion({ ...pendingVersion, configuration: {} }));
  assert.throws(() => decodeConfigurationState({ active: pendingVersion, table_identities: [] }));
  assert.throws(() => decodeConfigurationVersion({ ...pendingVersion, version: true }));
  assert.throws(() => decodeConfigurationValidation({ version_id: 2, active_version_id: 1, compatible: true, conflicts: [{ rule: "TABLE_REMOVED" }], checked_at: "2030-06-15T09:00:00Z" }));
});
test("el formulario conserva listas, secuencias y preferencias sin aplicar reglas de asignación", () => {
  const text = formatRules(managerConfiguration.assignment);
  assert.deepEqual(parseRules(text, managerConfiguration.assignment), managerConfiguration.assignment);
  assert.throws(() => parseRules({ ...text, interior_table_order: "1, foo" }, managerConfiguration.assignment));
  assert.throws(() => parseRules({ ...text, terrace_eight_person_preferences: "1: 1, 2\n1: 3, 4" }, managerConfiguration.assignment));
  assert.throws(() => parseRules({ ...text, terrace_small_table_priority: "1, 2," }, managerConfiguration.assignment));
});
test("una activación confirmada conserva versión y motivo tras perder la respuesta", async () => {
  const attempts: string[] = [];
  const flow = new ManagerConfigurationFlow(client((path, options) => {
    if (path.endsWith("activate/")) { attempts.push(options.body as string); if (attempts.length === 1) throw new Error("offline"); return json(activatedVersion, 201); }
    return json(pendingVersion);
  }));
  await flow.activate(2, 1, "Ampliar duración", 8, "csrf");
  assert.equal(flow.getSnapshot().uncertain, true); assert.equal(flow.hasPending(), true);
  await flow.activate(3, 1, "Otra propuesta", 8, "csrf");
  await flow.retry(9, "otra-identidad"); assert.equal(attempts.length, 1);
  await flow.check(8); assert.equal(flow.hasPending(), true);
  await flow.retry(8, "csrf-renovado");
  assert.equal(attempts.length, 2); assert.equal(attempts[0], attempts[1]);
  assert.equal(flow.hasPending(), false); assert.deepEqual(flow.getSnapshot().result, activatedVersion);
});
test("comprobar una activación incierta recupera el commit sin otra escritura", async () => {
  let writes = 0;
  const flow = new ManagerConfigurationFlow(client((_path, options) => { if (options.method === "POST") { writes++; throw new Error("respuesta perdida"); } return json(activatedVersion); }));
  await flow.activate(2, 1, "Ampliar duración", 8, "csrf");
  await flow.check(8);
  assert.equal(writes, 1); assert.equal(flow.hasPending(), false); assert.equal(flow.getSnapshot().result?.id, 2);
});
test("conflicto definitivo bloquea el resultado y obliga a validar de nuevo", async () => {
  const flow = new ManagerConfigurationFlow(client(() => failure("CONFIGURATION_INCOMPATIBLE", 409)));
  await flow.activate(2, 1, "Ampliar duración", 8, "csrf");
  assert.equal(flow.hasPending(), false); assert.equal(flow.getSnapshot().result, null);
  assert.match(flow.getSnapshot().error, /conflicto con reservas/);
});
test("un 403 posterior a una respuesta perdida conserva la operación pendiente", async () => {
  let attempt = 0;
  const flow = new ManagerConfigurationFlow(client(() => { if (++attempt === 1) throw new Error("offline"); return failure("PERMISSION_DENIED", 403); }));
  await flow.activate(2, 1, "Ampliar duración", 8, "csrf"); await flow.retry(8, "csrf");
  assert.equal(flow.hasPending(), true); assert.equal(flow.getSnapshot().uncertain, true);
});
test("una respuesta de otra versión nunca se muestra como activación confirmada", async () => {
  const flow = new ManagerConfigurationFlow(client(() => json({ ...activatedVersion, id: 99 }, 201)));
  await flow.activate(2, 1, "Ampliar duración", 8, "csrf");
  assert.equal(flow.getSnapshot().result, null); assert.equal(flow.hasPending(), true);
});
