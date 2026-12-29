import type { Board } from "../types/Board";
import type { Collection } from "../types/Collection";
import type { Task } from "../types/Task";

export interface DataStore {
  getOptionByKey(key: string): Promise<string | null>;
  updateOption(key: string, newValue: string): Promise<void>;

  createBoard(board: Board): Promise<number>;
  updateBoard(board: Board): Promise<void>;
  removeBoard(id: number): Promise<void>;
  getBoardById(id: number): Promise<Board | null>;
  getAllBoards(): Promise<Board[]>;

  createCollection(collection: Collection): Promise<number>;
  updateCollection(collection: Collection): Promise<void>;
  removeCollection(id: number): Promise<void>;
  getCollectionById(id: number): Promise<Collection | null>;
  getCollectionsByBoard(boardId: number): Promise<Collection[]>;
  getAllCollections(): Promise<Collection[]>;

  createTask(task: Task): Promise<void>;
  updateTask(task: Task): Promise<void>;
  setTaskStatus(id: number, status: Task["status"]): Promise<void>;
  updateTasksOrder(
    collectionId: number,
    tasks: { id: number; task_order: number }[],
  ): Promise<void>;
  removeTask(id: number): Promise<void>;
  getTaskById(id: number): Promise<Task | null>;
  getTasksByCollection(collectionId: number): Promise<Task[]>;
  getTasksByBoard(boardId: number): Promise<Task[]>;
  getAllTasks(): Promise<Task[]>;
}
