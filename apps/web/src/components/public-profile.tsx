import type { PublicProfile as Profile } from "../lib/profile-types";

function safeLink(value: string | null) {
  if (!value) return null;
  try {
    const link = new URL(value);
    return link.protocol === "http:" || link.protocol === "https:"
      ? link.href
      : null;
  } catch {
    return null;
  }
}

function Skills({ values }: { values: string[] }) {
  return values.length ? (
    <ul aria-label="Skills" className="flex flex-wrap gap-2">
      {values.map((skill) => (
        <li key={skill} className="rounded bg-slate-800 px-2 py-1 text-sm">
          {skill}
        </li>
      ))}
    </ul>
  ) : null;
}

export function PublicProfile({
  profile,
  preview = false,
}: {
  profile: Profile;
  preview?: boolean;
}) {
  const Heading = preview ? "h3" : "h1";
  const ProjectsHeading = preview ? "h4" : "h2";
  const ProjectHeading = preview ? "h5" : "h3";
  const detail = [profile.department, profile.graduationYear]
    .filter(Boolean)
    .join(" · ");

  return (
    <article className="grid gap-6 break-words">
      <header>
        <Heading className="text-3xl font-semibold">
          {profile.headline || profile.handle || "Your profile"}
        </Heading>
        {profile.handle && (
          <p className="mt-2 text-sky-300">@{profile.handle}</p>
        )}
        {detail && <p className="mt-1 text-slate-300">{detail}</p>}
      </header>
      {profile.bio && (
        <p className="whitespace-pre-wrap text-slate-200">{profile.bio}</p>
      )}
      <Skills values={profile.skills} />
      {profile.projects.length > 0 && (
        <section className="grid gap-4">
          <ProjectsHeading className="text-xl font-semibold">
            Projects
          </ProjectsHeading>
          {profile.projects.map((project) => {
            const repo = safeLink(project.repoUrl);
            const demo = safeLink(project.demoUrl);
            return (
              <div
                key={project.id}
                className="grid gap-3 rounded-lg border border-slate-700 p-4"
              >
                <ProjectHeading className="font-semibold">
                  {project.title}
                </ProjectHeading>
                {project.description && (
                  <p className="whitespace-pre-wrap text-slate-200">
                    {project.description}
                  </p>
                )}
                {project.techStack.length > 0 && (
                  <p className="text-sm text-slate-300">
                    {project.techStack.join(" · ")}
                  </p>
                )}
                {project.images.length > 0 && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {project.images.map((url) => (
                      <img
                        key={url}
                        src={url}
                        alt={project.title + " project image"}
                        loading="lazy"
                        className="rounded border border-slate-800"
                      />
                    ))}
                  </div>
                )}
                <Skills values={project.skills} />
                {(repo || demo) && (
                  <div className="flex gap-4 text-sky-300 underline">
                    {repo && (
                      <a href={repo} rel="noreferrer">
                        Repository
                      </a>
                    )}
                    {demo && (
                      <a href={demo} rel="noreferrer">
                        Demo
                      </a>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}
    </article>
  );
}
