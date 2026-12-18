import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Stack, Text, Code } from '@forge/react';
import { invoke } from '@forge/bridge';

function Byline() {
  const [p, setP] = useState(undefined);
  useEffect(() => { invoke('provenance').then(setP).catch(() => setP(null)); }, []);
  if (p === undefined) return <Text>Loading...</Text>;
  if (!p) return <Text>This page is not produced from Git.</Text>;
  return (
    <Stack space="space.050">
      <Text>Produced from Git. It will be overwritten; change the file in the repository.</Text>
      <Text>Repository: <Code>{p.source}</Code></Text>
      <Text>File: <Code>{p.path}</Code></Text>
      <Text>Commit: <Code>{p.commit}</Code></Text>
      <Text>Filed: {p.filedAt}</Text>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><Byline /></React.StrictMode>);
