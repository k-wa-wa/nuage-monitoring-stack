import type { ChannelNotificationMode } from '../types/chat'
import type { MessageId } from './t'

export const NOTIFICATION_MODE_LABEL_IDS = {
	normal: 'channelDetails.notifications.normal.label',
	silent: 'channelDetails.notifications.silent.label',
	off: 'channelDetails.notifications.off.label'
} as const satisfies Record<ChannelNotificationMode, MessageId>
