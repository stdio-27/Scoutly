import { readFileSync } from "node:fs";
import Ajv from "ajv";

const spec = JSON.parse(
  readFileSync(new URL("../apps/api/openapi.json", import.meta.url), "utf8"),
);
const ajv = new Ajv({ strict: false, validateFormats: false });
const validators = new Map();

function closedObjects(value) {
  if (Array.isArray(value)) return value.map(closedObjects);
  if (!value || typeof value !== "object") return value;
  const result = Object.fromEntries(
    Object.entries(value).map(([name, child]) => [name, closedObjects(child)]),
  );
  if (
    result.type === "object" &&
    result.properties &&
    result.additionalProperties === undefined
  )
    result.additionalProperties = false;
  return result;
}

const id = "https://scoutly.local/openapi";
ajv.addSchema(closedObjects(spec), id);

export function requestContract(method, pathname) {
  const path = pathname
    .replace(/^\/api\/management\//, "/")
    .replace(/^\/api\/editor\//, "/me/")
    .replace(/^\/api\/auth\//, "/auth/");
  const template = Object.keys(spec.paths)
    .sort((first, second) => first.includes("{") - second.includes("{"))
    .find((candidate) => {
      const expected = candidate.split("/");
      const actual = path.split("/");
      return (
        expected.length === actual.length &&
        expected.every(
          (part, index) => part.startsWith("{") || part === actual[index],
        )
      );
    });
  const operation = method.toLowerCase();
  const schema =
    spec.paths[template]?.[operation]?.requestBody?.content?.[
      "application/json"
    ]?.schema;
  if (!schema)
    throw new Error("No JSON request schema for " + method + " " + template);
  const key = method + " " + template;
  if (!validators.has(key)) {
    const pointer = template.replaceAll("~", "~0").replaceAll("/", "~1");
    validators.set(
      key,
      ajv.compile({
        $ref:
          id +
          "#/paths/" +
          pointer +
          "/" +
          operation +
          "/requestBody/content/application~1json/schema",
      }),
    );
  }
  return validators.get(key);
}
