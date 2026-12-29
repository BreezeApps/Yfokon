export type Role = "read" | "edit";

export type Access = "public" | "account";

export type Member = {
  email: string;
  role: Role;
  pending: boolean;
};

export type ShareLink = { token: string; url: string; access: Access; role: Role };

export type Share = {
  board_uid: string;
  role: Role | "owner";
  owner: string | null;
  members: Member[];
  links: ShareLink[];
};

export type SharedBoard = {
  board_uid: string;
  name: string;
  access: Access;
  role: Role;
  logged_in: boolean;
  joined: boolean;
};

export type SharingActions = {
  list(): Promise<Share[]>;
  setMember(boardUid: string, email: string, role: Role | null): Promise<Share>;
  searchUsers(typed: string): Promise<string[]>;
  addLink(boardUid: string, access: Access, role: Role): Promise<Share>;
  changeLink(boardUid: string, token: string, access: Access, role: Role): Promise<Share>;
  removeLink(boardUid: string, token: string): Promise<Share>;
};
