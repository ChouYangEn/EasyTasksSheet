import type { ComponentType } from 'react';
import {
  AddCommentEditor,
  NotifyUsersEditor,
  PostToChannelEditor,
  SetAssigneeEditor,
  SetStatusEditor,
  type ActionEditorProps,
} from './ActionEditors.tsx';

/** 動作類型 → 表單欄位元件（docs/design/automations.md「擴充動作」；沒有登記的類型只顯示「對哪個任務」） */
export const ACTION_EDITORS: Record<string, ComponentType<ActionEditorProps>> = {
  set_status: SetStatusEditor,
  set_assignee: SetAssigneeEditor,
  add_comment: AddCommentEditor,
  notify_users: NotifyUsersEditor,
  post_to_channel: PostToChannelEditor,
};
