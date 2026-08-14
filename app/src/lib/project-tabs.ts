export const PROJECT_TABS = [
  {
    id: "architecture",
    label: "Architecture",
  },
] as const

export type ProjectTabId = (typeof PROJECT_TABS)[number]["id"]

export type ProjectTabSelection = {
  projectId: string
  tabId: ProjectTabId
}
