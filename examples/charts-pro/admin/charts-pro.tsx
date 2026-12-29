// A third party's commercial plugin, for the end-to-end test: one admin screen.
import { Header, PageContent } from "sluurp/admin";

export const title = "Charts Pro";
export const icon = "graph";

export default () => (
  <>
    <Header title="Charts Pro" />
    <PageContent>
      <p class="text-sm text-muted-foreground">Charts of your collections will be here.</p>
    </PageContent>
  </>
);
