"use client";

import { useState, type FormEvent } from "react";
import { Button } from "../../../../components/ui/button";
import { blockClass, inputClass } from "../../../../lib/management";
import {
  kinds,
  openingLabels,
  periods,
  type Opening,
  type OpeningFields,
} from "../../../../lib/openings";

const blank: OpeningFields = {
  title: "",
  type: "internship",
  first30Days: "",
  description: "",
  location: null,
  remote: false,
  duration: null,
  payMin: null,
  payMax: null,
  payCurrency: null,
  payPeriod: null,
  payIsZero: false,
  eligibleGraduationYears: [],
  eligibleDepartments: [],
  responseDeadlineDays: null,
  closesAt: null,
  blindFirst: false,
  requirements: [],
};
const steps = ["The work", "Pay and eligibility", "Skills and proof"];
const split = (text: string) =>
  text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
const optionalNumber = (value: number) => (Number.isNaN(value) ? null : value);

function localDate(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

export function OpeningForm({
  existing,
  busy,
  onSave,
  onCancel,
}: {
  existing?: Opening;
  busy: boolean;
  onSave: (fields: OpeningFields) => Promise<void>;
  onCancel: () => void;
}) {
  const [step, setStep] = useState(0);
  const [fields, setFields] = useState<OpeningFields>(() => {
    if (!existing) return blank;
    const { id, status, ...draft } = existing;
    return id && status ? draft : blank;
  });
  const [years, setYears] = useState(fields.eligibleGraduationYears.join(", "));
  const [departments, setDepartments] = useState(
    fields.eligibleDepartments.join(", "),
  );
  const [closesAt, setClosesAt] = useState(localDate(fields.closesAt));
  const [issue, setIssue] = useState("");
  const [requirements, setRequirements] = useState(() =>
    fields.requirements.map((item, index) => ({ ...item, key: index })),
  );
  const [nextKey, setNextKey] = useState(requirements.length);

  function set<K extends keyof OpeningFields>(key: K, value: OpeningFields[K]) {
    setFields((previous) => ({ ...previous, [key]: value }));
  }

  function updateSkill(
    key: number,
    change: Partial<OpeningFields["requirements"][number]>,
  ) {
    setRequirements((items) =>
      items.map((item) => (item.key === key ? { ...item, ...change } : item)),
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIssue("");
    const eligibilityYears = split(years).map(Number);
    const eligibilityDepartments = split(departments);
    if (
      step >= 1 &&
      (eligibilityYears.length > 40 ||
        eligibilityYears.some(
          (year) => !Number.isInteger(year) || year < 1900 || year > 2200,
        ))
    ) {
      setIssue("Enter up to 40 graduation years from 1900 to 2200.");
      setStep(1);
      return;
    }
    if (
      step >= 1 &&
      (eligibilityDepartments.length > 40 ||
        eligibilityDepartments.some((department) => department.length > 100))
    ) {
      setIssue("Enter up to 40 departments of 100 characters or fewer.");
      setStep(1);
      return;
    }
    if (step < steps.length - 1) {
      setStep(step + 1);
      return;
    }
    void onSave({
      ...fields,
      ...(fields.payIsZero
        ? { payMin: null, payMax: null, payCurrency: null, payPeriod: null }
        : {}),
      eligibleGraduationYears: eligibilityYears,
      eligibleDepartments: eligibilityDepartments,
      closesAt: closesAt ? new Date(closesAt).toISOString() : null,
      requirements: requirements.map(({ skill, kind, proofExpected }) => ({
        skill,
        kind,
        proofExpected,
      })),
    });
  }

  return (
    <form className={blockClass} onSubmit={submit}>
      <h2 className="text-xl font-semibold">
        {existing ? "Edit requirement brief" : "New requirement brief"}
      </h2>
      <ol
        aria-label="Brief steps"
        className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-slate-300"
      >
        {steps.map((label, index) => (
          <li
            key={label}
            aria-current={step === index ? "step" : undefined}
            className={step === index ? "font-semibold text-sky-300" : ""}
          >
            {label}
          </li>
        ))}
      </ol>
      {issue && (
        <p role="alert" className="text-rose-300">
          {issue}
        </p>
      )}
      <fieldset disabled={busy} className="grid gap-4">
        <legend className="mb-3 font-medium">{steps[step]}</legend>
        {step === 0 && (
          <>
            <label>
              Opening title
              <input
                className={inputClass}
                required
                maxLength={150}
                value={fields.title}
                onChange={(event) => set("title", event.target.value)}
              />
            </label>
            <label>
              Opening type
              <select
                className={inputClass}
                value={fields.type}
                onChange={(event) =>
                  set("type", event.target.value as OpeningFields["type"])
                }
              >
                {kinds.map((kind) => (
                  <option key={kind} value={kind}>
                    {openingLabels[kind]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              First 30 days
              <textarea
                rows={3}
                className={inputClass}
                maxLength={5000}
                value={fields.first30Days}
                onChange={(event) => set("first30Days", event.target.value)}
              />
            </label>
            <label>
              Description
              <textarea
                rows={4}
                className={inputClass}
                maxLength={10000}
                value={fields.description}
                onChange={(event) => set("description", event.target.value)}
              />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label>
                Location
                <input
                  className={inputClass}
                  maxLength={160}
                  value={fields.location ?? ""}
                  onChange={(event) =>
                    set("location", event.target.value || null)
                  }
                />
              </label>
              <label>
                Duration
                <input
                  className={inputClass}
                  maxLength={100}
                  value={fields.duration ?? ""}
                  onChange={(event) =>
                    set("duration", event.target.value || null)
                  }
                />
              </label>
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={fields.remote}
                onChange={(event) => set("remote", event.target.checked)}
              />
              Remote
            </label>
          </>
        )}
        {step === 1 && (
          <>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={fields.payIsZero}
                onChange={(event) => set("payIsZero", event.target.checked)}
              />
              This opening is unpaid
            </label>
            {!fields.payIsZero && (
              <div className="grid gap-4 sm:grid-cols-2">
                <label>
                  Minimum pay
                  <input
                    type="number"
                    min={0}
                    max={9999999999.99}
                    step="0.01"
                    className={inputClass}
                    value={fields.payMin ?? ""}
                    onChange={(event) =>
                      set("payMin", optionalNumber(event.target.valueAsNumber))
                    }
                  />
                </label>
                <label>
                  Maximum pay
                  <input
                    type="number"
                    min={0}
                    max={9999999999.99}
                    step="0.01"
                    className={inputClass}
                    value={fields.payMax ?? ""}
                    onChange={(event) =>
                      set("payMax", optionalNumber(event.target.valueAsNumber))
                    }
                  />
                </label>
                <label>
                  Currency code
                  <input
                    className={inputClass}
                    placeholder="INR"
                    pattern="[A-Za-z]{3}"
                    maxLength={3}
                    value={fields.payCurrency ?? ""}
                    onChange={(event) =>
                      set("payCurrency", event.target.value || null)
                    }
                  />
                </label>
                <label>
                  Pay period
                  <select
                    className={inputClass}
                    value={fields.payPeriod ?? ""}
                    onChange={(event) =>
                      set(
                        "payPeriod",
                        (event.target.value ||
                          null) as OpeningFields["payPeriod"],
                      )
                    }
                  >
                    <option value="">Select a period</option>
                    {periods.map((period) => (
                      <option key={period} value={period}>
                        {period}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <label>
              Response deadline in days
              <input
                type="number"
                min={1}
                step={1}
                className={inputClass}
                value={fields.responseDeadlineDays ?? ""}
                onChange={(event) =>
                  set(
                    "responseDeadlineDays",
                    optionalNumber(event.target.valueAsNumber),
                  )
                }
              />
            </label>
            <label>
              Applications close at
              <input
                type="datetime-local"
                className={inputClass}
                value={closesAt}
                onChange={(event) => setClosesAt(event.target.value)}
              />
            </label>
            <p id="eligibility-help" className="text-sm text-slate-300">
              Separate values with commas. Leave a field blank to allow any
              value.
            </p>
            <label>
              Eligible graduation years
              <input
                aria-describedby="eligibility-help"
                className={inputClass}
                value={years}
                onChange={(event) => setYears(event.target.value)}
              />
            </label>
            <label>
              Eligible departments
              <input
                aria-describedby="eligibility-help"
                className={inputClass}
                value={departments}
                onChange={(event) => setDepartments(event.target.value)}
              />
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={fields.blindFirst}
                onChange={(event) => set("blindFirst", event.target.checked)}
              />
              Blind-first review
            </label>
          </>
        )}
        {step === 2 && (
          <>
            <p className="text-sm text-slate-300">
              Before publishing, add at least one must-have skill and describe
              what proof you expect to see.
            </p>
            {requirements.map(({ key, skill, kind, proofExpected }, index) => (
              <fieldset
                className="grid gap-3 rounded border border-slate-700 p-4"
                key={key}
              >
                <legend className="px-1">Requirement {index + 1}</legend>
                <label>
                  Skill
                  <input
                    className={inputClass}
                    required
                    maxLength={40}
                    value={skill}
                    onChange={(event) =>
                      updateSkill(key, { skill: event.target.value })
                    }
                  />
                </label>
                <label>
                  Priority
                  <select
                    className={inputClass}
                    value={kind}
                    onChange={(event) =>
                      updateSkill(key, {
                        kind: event.target.value as typeof kind,
                      })
                    }
                  >
                    <option value="must">Must have</option>
                    <option value="nice">Nice to have</option>
                  </select>
                </label>
                <label>
                  Expected proof
                  <textarea
                    rows={3}
                    maxLength={1000}
                    className={inputClass}
                    value={proofExpected}
                    onChange={(event) =>
                      updateSkill(key, { proofExpected: event.target.value })
                    }
                  />
                </label>
                <Button
                  type="button"
                  variant="outline"
                  className="justify-self-start"
                  aria-label={"Remove requirement " + (index + 1)}
                  onClick={() =>
                    setRequirements((items) =>
                      items.filter((item) => item.key !== key),
                    )
                  }
                >
                  Remove
                </Button>
              </fieldset>
            ))}
            <Button
              type="button"
              variant="outline"
              className="justify-self-start"
              disabled={requirements.length >= 40}
              onClick={() => {
                setRequirements((items) => [
                  ...items,
                  { key: nextKey, skill: "", kind: "must", proofExpected: "" },
                ]);
                setNextKey((key) => key + 1);
              }}
            >
              Add skill
            </Button>
          </>
        )}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
        {step > 0 && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setIssue("");
              setStep(step - 1);
            }}
          >
            Back
          </Button>
        )}
        <Button type="submit" disabled={busy}>
          {step < steps.length - 1
            ? "Continue"
            : existing
              ? "Save brief"
              : "Save draft"}
        </Button>
      </div>
    </form>
  );
}
