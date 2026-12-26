/** Same shapes as server/src/sync.rs. */
export const PROTOCOL = 1;

export type RemoteBoard = {
  uid: string;
  name: string;
  color: string | null;
  created_at: number;
  content_at: number;
};

export type RemoteCollection = {
  uid: string;
  board_uid: string;
  names: string;
  color: string | null;
  created_at: number;
  content_at: number;
};

export type RemoteTask = {
  uid: string;
  collection_uid: string;
  task_order: number;
  names: string | null;
  descriptions: string | null;
  due_date: string | null;
  status: "pending" | "done";
  created_at: number;
  content_at: number;
  status_at: number;
  position_at: number;
};

export type Deletion = { kind: "board" | "collection" | "task"; uid: string };

export type Changes = {
  boards: RemoteBoard[];
  collections: RemoteCollection[];
  tasks: RemoteTask[];
  deletions: Deletion[];
};

export type SyncRequest = Changes & {
  protocol: number;
  epoch: string;
  cursor: number;
};

export type SyncResponse = SyncRequest & { reset: boolean };
