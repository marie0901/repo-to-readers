import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, Heading, Inline, Label, SectionMessage, Select, Stack, Tab, TabList, TabPanel, Tabs,
  Text, Textfield, Toggle, User, UserPicker, Lozenge, Spinner, Code,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const OUTCOME_APPEARANCE = { filed: 'success', unchanged: 'default', deleted: 'moved', rejected: 'removed', failed: 'removed' };

function SettingsTab({ state, onSaved }) {
  const [draft, setDraft] = useState(state.settings);
  const [picked, setPicked] = useState(null);
  const [label, setLabel] = useState('');
  const [space, setSpace] = useState(null);
  const [parent, setParent] = useState('');
  const [msg, setMsg] = useState(null);
  const spaceOptions = state.spaces.map((s) => ({ label: s.name + ' (' + s.key + ')', value: s.id }));
  const spaceName = (id) => (state.spaces.find((s) => s.id === id) || { name: id }).name;

  const save = async () => {
    setMsg(null);
    const r = await invoke('saveSettings', { settings: draft });
    if (r.ok) { setMsg({ ok: true, text: 'Saved.' }); setDraft(r.settings); onSaved(); } else setMsg({ ok: false, text: r.errors.join('; ') });
  };

  const audienceRows = Object.entries(draft.audiences || {}).map(([l, t]) => ({
    key: l,
    cells: [
      { key: 'l', content: l },
      { key: 's', content: spaceName(t.spaceId) },
      { key: 'p', content: t.parentPageId || '(top level)' },
      { key: 'x', content: <Button appearance="subtle" onClick={() => { const a = { ...draft.audiences }; delete a[l]; setDraft({ ...draft, audiences: a }); }}>Remove</Button> },
    ],
  }));

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading as="h3">Inbox space</Heading>
        <Text>The command-line sender writes into this one space after a merge. The app reads only pages in it.</Text>
        <Select
          options={spaceOptions}
          value={spaceOptions.find((o) => o.value === draft.inboxSpaceId) || null}
          onChange={(o) => setDraft({ ...draft, inboxSpaceId: o && o.value, inboxSpaceKey: o && (state.spaces.find((s) => s.id === o.value) || {}).key })}
        />
      </Stack>
      <Stack space="space.100">
        <Heading as="h3">Allowed authors</Heading>
        <Text>Only documents from these accounts are filed: the account a person connects their coding agent with (agent tool), and the account that writes inbox pages (sender).</Text>
        {(draft.allowedAuthors || []).map((id) => (
          <Inline key={id} space="space.100" alignBlock="center">
            <User accountId={id} />
            <Text>{id}</Text>
            <Button appearance="subtle" onClick={() => setDraft({ ...draft, allowedAuthors: draft.allowedAuthors.filter((x) => x !== id) })}>Remove</Button>
          </Inline>
        ))}
        <Inline space="space.100" alignBlock="end">
          <Box xcss={{ width: '320px' }}>
            <UserPicker label="Add an author" name="author" onChange={(u) => setPicked(u && (u.id || u.accountId))} />
          </Box>
          <Button onClick={() => { if (picked && !draft.allowedAuthors.includes(picked)) setDraft({ ...draft, allowedAuthors: [...draft.allowedAuthors, picked] }); }}>Add</Button>
        </Inline>
      </Stack>
      <Stack space="space.100">
        <Heading as="h3">Audiences</Heading>
        <Text>Each audience label is filed into a space, optionally under a parent page. The agent tool shows these labels to the assistant that proposes what goes where.</Text>
        <DynamicTable head={{ cells: [{ key: 'l', content: 'Label' }, { key: 's', content: 'Space' }, { key: 'p', content: 'Parent page id' }, { key: 'x', content: '' }] }} rows={audienceRows} emptyView="No audiences yet" />
        <Inline space="space.100" alignBlock="end">
          <Stack><Label labelFor="aud-label">Label</Label><Textfield id="aud-label" value={label} onChange={(e) => setLabel(e.target.value)} /></Stack>
          <Box xcss={{ width: '260px' }}><Stack><Label labelFor="aud-space">Space</Label><Select inputId="aud-space" options={spaceOptions} value={space} onChange={setSpace} /></Stack></Box>
          <Stack><Label labelFor="aud-parent">Parent page id (optional)</Label><Textfield id="aud-parent" value={parent} onChange={(e) => setParent(e.target.value)} /></Stack>
          <Button onClick={() => {
            const l = label.trim().toLowerCase();
            if (!l || !space) return;
            setDraft({ ...draft, audiences: { ...draft.audiences, [l]: { spaceId: space.value, parentPageId: parent.trim() || null } } });
            setLabel(''); setSpace(null); setParent('');
          }}>Add audience</Button>
        </Inline>
      </Stack>
      <Stack space="space.100">
        <Heading as="h3">Agent tool</Heading>
        <Text>Coding agents hand a Markdown document to this app through the Atlassian MCP server. The app checks the author, cleans the document, draws diagrams, stamps the source and files the page. External access is switched on per site in Atlassian Administration (Apps, Connected apps, this app, Tools).</Text>
        {state.toolEndpoint && <Text>Address for the agent: <Code>{state.toolEndpoint}</Code></Text>}
        <Inline space="space.100" alignBlock="center">
          <Toggle id="agent-tool" isChecked={(draft.options || {}).agentTool !== false} onChange={(e) => setDraft({ ...draft, options: { ...draft.options, agentTool: e.target.checked } })} />
          <Label labelFor="agent-tool">Accept documents through the agent tool</Label>
        </Inline>
      </Stack>
      {msg && <SectionMessage appearance={msg.ok ? 'success' : 'error'}><Text>{msg.text}</Text></SectionMessage>}
      <Inline><Button appearance="primary" onClick={save}>Save settings</Button></Inline>
    </Stack>
  );
}

function LogTab({ log, reload }) {
  const rows = log.map((e, i) => ({
    key: String(i),
    cells: [
      { key: 't', content: e.time ? e.time.replace('T', ' ').slice(0, 19) : '' },
      { key: 'p', content: e.via === 'agent tool'
        ? (e.source || '') + ' :: ' + (e.path || '') + ' (agent tool, commit ' + (e.commit || '?') + ')'
        : (e.inboxTitle || '') + ' (' + e.inboxPageId + ', v' + (e.version || '?') + ')' },
      { key: 'a', content: e.author ? <User accountId={e.author} /> : '' },
      { key: 'o', content: <Lozenge appearance={OUTCOME_APPEARANCE[e.outcome] || 'default'}>{e.outcome}</Lozenge> },
      { key: 'r', content: e.reason || '' },
    ],
  }));
  return (
    <Stack space="space.200">
      <Inline><Button onClick={reload}>Refresh</Button></Inline>
      <DynamicTable
        head={{ cells: [{ key: 't', content: 'Time (UTC)' }, { key: 'p', content: 'Document' }, { key: 'a', content: 'Author' }, { key: 'o', content: 'Outcome' }, { key: 'r', content: 'Reason' }] }}
        rows={rows} rowsPerPage={25} emptyView="Nothing has been processed yet"
      />
    </Stack>
  );
}

function ExampleTab({ onDone }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const run = async () => {
    setBusy(true); setResult(null);
    try { setResult(await invoke('createExample')); onDone(); } finally { setBusy(false); }
  };
  return (
    <Stack space="space.200">
      <Text>Creates what is missing (an inbox space and two audience spaces, or parent pages if spaces cannot be created), maps the audiences "product" and "support", and writes three sample inbox pages: two that are filed (with Mermaid diagrams, one with content that must be cleaned) and one that is rejected because its audience is not mapped. The sample pages are written by this app's own account; only those exact page versions are trusted, the allowed-author list is not changed. Open the Log tab after about half a minute.</Text>
      <Inline><Button appearance="primary" isDisabled={busy} onClick={run}>Create example</Button>{busy && <Spinner />}</Inline>
      {result && result.ok && (
        <SectionMessage appearance="success" title="Example written">
          {(result.notes || []).map((n, i) => <Text key={'n' + i}>{n}</Text>)}
          {(result.pages || []).map((p) => <Text key={p.pageId}>{p.title} (page {p.pageId})</Text>)}
        </SectionMessage>
      )}
      {result && !result.ok && <SectionMessage appearance="error"><Text>{result.error}</Text></SectionMessage>}
    </Stack>
  );
}

function App() {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const load = () => invoke('getState').then(setState).catch((e) => setError(String(e && e.message ? e.message : e)));
  useEffect(() => { load(); }, []);
  if (error) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (!state) return <Spinner />;
  return (
    <Tabs id="bridge-admin">
      <TabList>
        <Tab>Settings</Tab>
        <Tab>Log</Tab>
        <Tab>Example</Tab>
      </TabList>
      <TabPanel><Box padding="space.200"><SettingsTab key={state.settings.rev} state={state} onSaved={load} /></Box></TabPanel>
      <TabPanel><Box padding="space.200"><LogTab log={state.log} reload={load} /></Box></TabPanel>
      <TabPanel><Box padding="space.200"><ExampleTab onDone={load} /></Box></TabPanel>
    </Tabs>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
