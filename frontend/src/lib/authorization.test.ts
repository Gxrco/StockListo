import { expect, it } from "vitest";
import { needsAuthorization } from "./authorization";

const user = (rol: string, over = {}) => ({ id: "u", nombre: "Ana", email: "a@test.dev", rol,
  autorizaciones: { ingresoOperador: true, despacho: false, umbralUnidades: 100, umbralMonto: "5000.00", ...over } });

it("queues operator ingresses only while the policy asks for it", () => {
  expect(needsAuthorization(user("OPERATOR"), "INGRESO")).toBe(true);
  expect(needsAuthorization(user("OPERATOR", { ingresoOperador: false }), "INGRESO")).toBe(false);
  expect(needsAuthorization(user("ADMIN"), "INGRESO")).toBe(false);
});
it("applies inclusive dispatch thresholds to every role", () => {
  for (const rol of ["ADMIN", "OPERATOR"]) {
    expect(needsAuthorization(user(rol), "DESPACHO", 99, "4999.9999")).toBe(false);
    expect(needsAuthorization(user(rol), "DESPACHO", 100, "0")).toBe(true);
    expect(needsAuthorization(user(rol), "DESPACHO", 1, "5000")).toBe(true);
  }
  expect(needsAuthorization(user("OPERATOR", { despacho: true }), "DESPACHO", 1, "1")).toBe(true);
  expect(needsAuthorization(user("ADMIN", { despacho: true }), "DESPACHO", 1, "1")).toBe(false);
});
it("does not guess without a policy", () => {
  expect(needsAuthorization(null, "INGRESO")).toBeUndefined();
  expect(needsAuthorization({ ...user("ADMIN"), autorizaciones: undefined }, "DESPACHO", 1, "1")).toBeUndefined();
});
