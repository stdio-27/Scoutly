"use client";

import { browserApi, browserData } from "../../../lib/browser-api";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "../../../components/ui/button";
import { PublicProfile } from "../../../components/public-profile";
import type {
  Profile,
  Project,
  ProjectFields,
} from "../../../lib/profile-types";
import { SkillPicker } from "./skill-picker";

const field = "rounded border border-slate-600 bg-slate-900 p-2";
const newProject: ProjectFields = {
  title: "",
  description: "",
  techStack: [],
  repoUrl: null,
  demoUrl: null,
  status: "draft",
  skills: [],
};

export function ProfileEditor({
  initialProfile,
  initialProjects,
}: {
  initialProfile: Profile;
  initialProjects: Project[];
}) {
  const [profile, setProfile] = useState(initialProfile);
  const [savedProfile, setSavedProfile] = useState(initialProfile);
  const [projects, setProjects] = useState(initialProjects);
  const [draft, setDraft] = useState<(ProjectFields & { id?: string }) | null>(
    null,
  );
  const [techStack, setTechStack] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  function changeProfile<Name extends keyof Profile>(
    name: Name,
    value: Profile[Name],
  ) {
    setProfile((current) => ({ ...current, [name]: value }));
  }

  function changeProject<Name extends keyof ProjectFields>(
    name: Name,
    value: ProjectFields[Name],
  ) {
    setDraft((current) => current && { ...current, [name]: value });
  }

  function editProject(project?: Project) {
    if (project) {
      const {
        id,
        title,
        description,
        repoUrl,
        demoUrl,
        techStack,
        status,
        skills,
      } = project;
      setDraft({
        id,
        title,
        description,
        repoUrl,
        demoUrl,
        techStack,
        status,
        skills,
      });
    } else setDraft(newProject);
    setTechStack(project?.techStack.join(", ") ?? "");
    setMessage("");
    setError("");
  }

  async function perform(work: () => Promise<string>) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      setMessage(await work());
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The request failed. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    const {
      handle,
      headline,
      bio,
      department,
      graduationYear,
      visibility,
      skills,
    } = profile;
    await perform(async () => {
      const saved = browserData(
        await browserApi("editor").PUT("/me/profile", {
          body: {
            handle,
            headline,
            bio,
            department,
            graduationYear,
            visibility,
            skills,
          },
        }),
      );
      setProfile(saved);
      setSavedProfile(saved);
      return "Profile saved.";
    });
  }

  async function saveProject(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const { id, ...fields } = draft;
    await perform(async () => {
      const api = browserApi("editor");
      const body = {
        ...fields,
        techStack: techStack
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
      };
      const saved = browserData(
        id
          ? await api.PUT("/me/projects/{id}", {
              params: { path: { id } },
              body,
            })
          : await api.POST("/me/projects", { body }),
      );
      setProjects((current) =>
        id
          ? current.map((project) => (project.id === id ? saved : project))
          : [saved, ...current],
      );
      setDraft(null);
      await refreshCompleteness();
      return "Project saved.";
    });
  }

  async function refreshCompleteness() {
    const { response, data } = await browserApi("editor").GET("/me/profile", {
      cache: "no-store",
    });
    if (response.ok && data) {
      const { completeness } = data;
      setSavedProfile((current) => ({ ...current, completeness }));
    }
  }

  async function removeProject(id: string, title: string) {
    if (!window.confirm("Delete " + title + "?")) return;
    await perform(async () => {
      browserData(
        await browserApi("editor").DELETE("/me/projects/{id}", {
          params: { path: { id } },
        }),
      );
      setProjects((current) => current.filter((project) => project.id !== id));
      if (draft?.id === id) setDraft(null);
      await refreshCompleteness();
      return "Project deleted.";
    });
  }

  const editedProject = projects.find((project) => project.id === draft?.id);

  async function uploadImage(projectId: string, file: File) {
    await perform(async () => {
      const mimeType = file.type;
      if (
        mimeType !== "image/png" &&
        mimeType !== "image/jpeg" &&
        mimeType !== "image/webp"
      )
        throw new Error("Choose a PNG, JPEG or WebP image.");
      const api = browserApi("editor");
      const { id, url } = browserData(
        await api.POST("/me/projects/{projectId}/uploads", {
          params: { path: { projectId } },
          body: { mimeType, byteSize: file.size },
        }),
      );
      const stored = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!stored.ok) throw new Error("The image could not be uploaded.");
      browserData(
        await api.POST("/me/projects/{projectId}/uploads/{id}/complete", {
          params: { path: { projectId, id } },
        }),
      );
      const project = browserData(
        await api.GET("/me/projects/{id}", {
          params: { path: { id: projectId } },
        }),
      );
      setProjects((current) =>
        current.map((item) => (item.id === projectId ? project : item)),
      );
      return "Project image added.";
    });
  }

  const visibleProjects = projects.filter(
    (project) => project.status === "published" && project.id !== draft?.id,
  );
  if (draft?.status === "published")
    visibleProjects.unshift({
      ...draft,
      id: draft.id ?? "preview",
      images: editedProject?.images ?? [],
      source: editedProject?.source ?? "manual",
      suggestedSkills: editedProject?.suggestedSkills ?? [],
      techStack: techStack
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    });

  return (
    <main className="mx-auto grid max-w-6xl gap-8 px-6 py-10 lg:grid-cols-2">
      <div className="grid gap-8">
        <header>
          <h1 className="text-3xl font-semibold">Edit your profile</h1>
          <p className="mt-2 text-slate-300">
            Profile completeness {savedProfile.completeness}%
          </p>
          {savedProfile.handle && savedProfile.visibility === "public" && (
            <Link
              className="mt-2 inline-block text-sky-300 underline"
              href={"/s/" + savedProfile.handle}
            >
              View public profile
            </Link>
          )}
        </header>
        {message && (
          <p role="status" className="text-emerald-300">
            {message}
          </p>
        )}
        {error && (
          <p role="alert" className="text-rose-300">
            {error}
          </p>
        )}
        <form onSubmit={saveProfile} className="grid gap-4">
          <fieldset disabled={busy} className="grid gap-4">
            <label className="grid gap-2">
              Handle
              <input
                className={field}
                required
                minLength={2}
                maxLength={60}
                pattern="[A-Za-z0-9][A-Za-z0-9\-]{1,59}"
                value={profile.handle}
                onChange={(event) =>
                  changeProfile("handle", event.target.value)
                }
              />
            </label>
            <label className="grid gap-2">
              Headline
              <input
                className={field}
                maxLength={140}
                value={profile.headline}
                onChange={(event) =>
                  changeProfile("headline", event.target.value)
                }
              />
            </label>
            <label className="grid gap-2">
              Bio
              <textarea
                className={field}
                rows={4}
                maxLength={2000}
                value={profile.bio}
                onChange={(event) => changeProfile("bio", event.target.value)}
              />
            </label>
            <label className="grid gap-2">
              Department
              <input
                className={field}
                maxLength={100}
                value={profile.department ?? ""}
                onChange={(event) =>
                  changeProfile("department", event.target.value || null)
                }
              />
            </label>
            <label className="grid gap-2">
              Graduation year
              <input
                className={field}
                type="number"
                min={1900}
                max={2200}
                value={profile.graduationYear ?? ""}
                onChange={(event) =>
                  changeProfile(
                    "graduationYear",
                    event.target.value ? event.target.valueAsNumber : null,
                  )
                }
              />
            </label>
            <div className="grid gap-2">
              <label htmlFor="profile-visibility">Visibility</label>
              <select
                id="profile-visibility"
                className={field}
                value={profile.visibility}
                onChange={(event) =>
                  changeProfile(
                    "visibility",
                    event.target.value as Profile["visibility"],
                  )
                }
              >
                <option value="hidden">Hidden</option>
                <option value="recruiters_only">Approved recruiters</option>
                <option value="public">Public</option>
              </select>
            </div>
            <SkillPicker
              label="Profile skills"
              skills={profile.skills}
              onChange={(skills) => changeProfile("skills", skills)}
            />
            <Button type="submit">Save profile</Button>
          </fieldset>
        </form>

        <section
          id="projects"
          className="grid gap-4 border-t border-slate-800 pt-6"
        >
          <Link href="/account/github" className="text-sky-300 underline">
            Import from GitHub
          </Link>
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-xl font-semibold">Projects</h2>
            <Button
              type="button"
              disabled={busy}
              variant="outline"
              onClick={() => editProject()}
            >
              New project
            </Button>
          </div>
          {projects.length === 0 && !draft && (
            <p className="text-slate-300">Add a project to show your work.</p>
          )}
          {projects.map((project) => (
            <div
              key={project.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-700 p-3"
            >
              <div>
                <p className="font-medium">{project.title}</p>
                <p className="text-sm capitalize text-slate-300">
                  {project.status}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  disabled={busy}
                  aria-label={"Edit " + project.title}
                  variant="outline"
                  onClick={() => editProject(project)}
                >
                  Edit
                </Button>
                <Button
                  type="button"
                  disabled={busy}
                  aria-label={"Delete " + project.title}
                  variant="outline"
                  onClick={() => void removeProject(project.id, project.title)}
                >
                  Delete
                </Button>
              </div>
            </div>
          ))}
          {draft && (
            <form onSubmit={saveProject}>
              <fieldset
                disabled={busy}
                className="grid gap-4 rounded-lg border border-slate-700 p-4"
              >
                <legend className="px-1 font-semibold">
                  {draft.id ? "Edit project" : "New project"}
                </legend>
                <label className="grid gap-2">
                  Project title
                  <input
                    className={field}
                    required
                    maxLength={120}
                    value={draft.title}
                    onChange={(event) =>
                      changeProject("title", event.target.value)
                    }
                  />
                </label>
                <label className="grid gap-2">
                  Description
                  <textarea
                    className={field}
                    rows={4}
                    maxLength={3000}
                    value={draft.description}
                    onChange={(event) =>
                      changeProject("description", event.target.value)
                    }
                  />
                </label>
                <label className="grid gap-2">
                  Tech stack (comma-separated)
                  <input
                    className={field}
                    value={techStack}
                    onChange={(event) => setTechStack(event.target.value)}
                  />
                </label>
                <label className="grid gap-2">
                  Repository URL
                  <input
                    className={field}
                    type="url"
                    maxLength={2048}
                    value={draft.repoUrl ?? ""}
                    onChange={(event) =>
                      changeProject("repoUrl", event.target.value || null)
                    }
                  />
                </label>
                <label className="grid gap-2">
                  Demo URL
                  <input
                    className={field}
                    type="url"
                    maxLength={2048}
                    value={draft.demoUrl ?? ""}
                    onChange={(event) =>
                      changeProject("demoUrl", event.target.value || null)
                    }
                  />
                </label>
                <label className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={draft.status === "published"}
                    onChange={(event) =>
                      changeProject(
                        "status",
                        event.target.checked ? "published" : "draft",
                      )
                    }
                  />
                  Publish project
                </label>
                <SkillPicker
                  label="Project skills"
                  skills={draft.skills}
                  onChange={(skills) => changeProject("skills", skills)}
                />
                {editedProject?.suggestedSkills.length ? (
                  <div className="grid gap-2">
                    <p>Suggested skills from GitHub</p>
                    <div className="flex flex-wrap gap-2">
                      {editedProject.suggestedSkills.map((skill) => (
                        <Button
                          key={skill}
                          type="button"
                          variant="outline"
                          disabled={
                            draft.skills.length >= 20 ||
                            draft.skills.some(
                              (value) =>
                                value.toLowerCase() === skill.toLowerCase(),
                            )
                          }
                          onClick={() =>
                            changeProject("skills", [...draft.skills, skill])
                          }
                        >
                          Add {skill}
                        </Button>
                      ))}
                    </div>
                  </div>
                ) : null}
                {draft.id && (
                  <label className="grid gap-2">
                    Project image
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (file && draft.id) void uploadImage(draft.id, file);
                      }}
                    />
                    <span className="text-sm text-slate-300">
                      PNG, JPEG, or WebP up to 5 MB.
                    </span>
                  </label>
                )}
                {editedProject?.images.length ? (
                  <div className="grid grid-cols-2 gap-2">
                    {editedProject.images.map((url) => (
                      <img
                        key={url}
                        src={url}
                        alt="Project image"
                        className="rounded"
                      />
                    ))}
                  </div>
                ) : null}
                <div className="flex gap-2">
                  <Button type="submit">Save project</Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setDraft(null)}
                  >
                    Cancel
                  </Button>
                </div>
              </fieldset>
            </form>
          )}
        </section>
      </div>
      <aside
        aria-label="Live preview"
        className="self-start rounded-xl border border-slate-700 p-5 lg:sticky lg:top-6"
      >
        <h2 className="mb-5 text-sm font-semibold uppercase tracking-widest text-slate-300">
          Live preview
        </h2>
        {profile.visibility !== "public" && (
          <p className="mb-4 text-sm text-amber-200">
            Your profile is private on the public page.
          </p>
        )}
        <PublicProfile
          preview
          profile={{ ...profile, projects: visibleProjects }}
        />
      </aside>
    </main>
  );
}
