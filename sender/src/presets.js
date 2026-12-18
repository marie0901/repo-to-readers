// Default rules per spec workflow. Checked after the team's own rules; first match wins.
//
// Three kinds of document are meant for readers outside the team that wrote them:
//   - the product requirements document (PRD): what is built and why;
//   - the design document or RFC: how it is built, with its diagrams;
//   - the guide for customer support. No workflow has a fixed place for it, so no preset
//     names it: it needs a rule of the team's own (see the starter file written by `init`).
// Task lists, delta specs, archives and agent steering or memory files are not published.
// Files no rule names are never sent.

const TEMPLATES = '{0000-template,template,adr-template,README,readme,index}.md';

export const PRESETS = {
  // A repository that holds only the documents meant for readers outside engineering:
  //   initiatives/<name>/README.md   the page of the initiative
  //   initiatives/<name>/*.md        its PRD and design documents, filed under that page
  //   support/**/*.md                long-lived guides for customer support, by topic
  'docs-repo': [
    { files: 'initiatives/*/README.md', audience: 'product' },
    { files: 'initiatives/*/*.md', audience: 'product', parent: '{dirpath}/README.md' },
    { files: `support/**/${TEMPLATES}`, publish: false },
    { files: 'support/**/*.md', audience: 'support' },
  ],
  kiro: [
    { files: '.kiro/specs/*/requirements.md', audience: 'product', title: '{dir}: requirements' },
    { files: '.kiro/specs/*/bugfix.md', audience: 'product', title: '{dir}: bug fix' },
    { files: '.kiro/specs/*/design.md', audience: 'product', title: '{dir}: design' },
    { files: '.kiro/specs/*/tasks.md', publish: false },
    { files: '.kiro/steering/**', publish: false },
  ],
  'spec-kit': [
    { files: 'specs/*/spec.md', audience: 'product', title: '{dir}: {heading}' },
    { files: 'specs/*/plan.md', audience: 'product', title: '{dir}: plan' },
    { files: 'product/*.md', audience: 'product' },
    { files: ['specs/*/tasks.md', 'specs/*/quickstart.md', 'specs/*/research.md',
      'specs/*/data-model.md', 'specs/*/contracts/**'], publish: false },
    { files: '.specify/**', publish: false },
  ],
  openspec: [
    { files: 'openspec/changes/archive/**', publish: false },
    { files: 'openspec/specs/*/spec.md', audience: 'product', title: '{dir}: {heading}' },
    { files: 'openspec/changes/*/proposal.md', audience: 'product', title: 'Proposed change {dir}: {heading}' },
    { files: 'openspec/changes/*/design.md', audience: 'product', title: 'Proposed change {dir}: design' },
    { files: ['openspec/changes/*/tasks.md', 'openspec/changes/*/specs/**'], publish: false },
    { files: ['openspec/project.md', 'openspec/AGENTS.md'], publish: false },
  ],
  bmad: [
    { files: ['_bmad-output/**/*{prd,PRD}*.md', '_bmad-output/**/*{brief,Brief}*.md',
      '_bmad-output/**/*{prfaq,PRFAQ,pr-faq}*.md', '_bmad-output/**/*{launch,Launch}*.md',
      '_bmad-output/**/*{architecture,Architecture}*.md'], audience: 'product' },
    { files: '_bmad-output/**', publish: false },
  ],
  // PRD files as the ai-dev-tasks and Ralph prompts write them.
  'prd-tasks': [
    { files: 'tasks/prd-*.md', audience: 'product' },
    { files: 'tasks/tasks-*.md', publish: false },
  ],
  // Design documents written by the Superpowers brainstorming skill.
  superpowers: [
    { files: 'docs/superpowers/specs/*.md', audience: 'product' },
  ],
  // Numbered RFC files. `text/NNNN-name.md` is the layout of the Rust RFC repository; the other
  // folders are common names for the same thing.
  rfcs: [
    { files: ['text', 'rfcs', 'docs/rfcs', 'docs/rfc'].map((d) => `${d}/${TEMPLATES}`), publish: false },
    { files: ['text/[0-9]*-*.md', 'rfcs/**/*.md', 'docs/rfcs/**/*.md', 'docs/rfc/**/*.md'], audience: 'product' },
  ],
};

export const PRESET_NAMES = Object.keys(PRESETS);

// `init` turns only these on by itself. The others publish the working specs of a team and its
// coding agents, which normally stay in Git: `init` names them and leaves the choice to the team.
export const AUTO_PRESETS = ['docs-repo'];

// How `init` recognises a workflow: any one marker is enough. A string is a path that exists;
// { dir, file } is a folder with a directly contained file whose name matches; { dir, child } is
// a folder with a sub-folder that holds the named file.
export const PRESET_MARKERS = {
  'docs-repo': ['initiatives'],
  kiro: ['.kiro/specs', '.kiro/steering'],
  // `specs/` alone is too common a name: require Spec Kit's own folder or its spec.md layout.
  'spec-kit': ['.specify', { dir: 'specs', child: 'spec.md' }],
  openspec: ['openspec'],
  bmad: ['_bmad-output', '_bmad'],
  'prd-tasks': [{ dir: 'tasks', file: /^prd-.+\.md$/ }],
  superpowers: ['docs/superpowers/specs'],
  rfcs: ['rfcs', 'docs/rfcs', 'docs/rfc', { dir: 'text', file: /^\d{4}-.+\.md$/ }],
};
