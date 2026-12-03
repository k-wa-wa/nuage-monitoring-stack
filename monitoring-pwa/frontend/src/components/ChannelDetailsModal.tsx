import { Button, ListItem, ListRadioGroup, ListRadioItem, ListSection, Modal, Spinner } from '@nuage/ui'
import { Bell, BellOff, Check, ChevronLeft, VolumeX } from 'lucide-react'
import { defineMessages, useIntl } from 'react-intl'
import { channelNotificationMessages } from '../i18n/messages'
import type { Channel, ChannelNotificationMode } from '../types/chat'

const messages = defineMessages<{
	notificationsRow: {}
	notificationsTitle: {}
	aboutSection: {}
	topicLabel: {}
	purposeLabel: {}
	settingsSection: {}
	backToDetails: {}
	targetChannel: { title: string }
	currentMode: { mode: string }
	radioGroupLabel: { title: string }
	footerNote: {}
}>({
	notificationsRow: {
		id: 'channelDetails.notificationsRow',
		defaultMessage: '通知'
	},
	notificationsTitle: {
		id: 'channelDetails.notificationsTitle',
		defaultMessage: '通知設定'
	},
	aboutSection: {
		id: 'channelDetails.aboutSection',
		defaultMessage: 'このチャンネルについて'
	},
	topicLabel: {
		id: 'channelDetails.topicLabel',
		defaultMessage: 'トピック'
	},
	purposeLabel: {
		id: 'channelDetails.purposeLabel',
		defaultMessage: '説明'
	},
	settingsSection: {
		id: 'channelDetails.settingsSection',
		defaultMessage: '設定'
	},
	backToDetails: {
		id: 'channelDetails.backToDetails',
		defaultMessage: 'チャンネル詳細に戻る'
	},
	targetChannel: {
		id: 'channelDetails.targetChannel',
		defaultMessage: '{title} の通知'
	},
	currentMode: {
		id: 'channelDetails.currentMode',
		defaultMessage: '現在: {mode}'
	},
	radioGroupLabel: {
		id: 'channelDetails.radioGroupLabel',
		defaultMessage: '{title} のプッシュ通知設定'
	},
	footerNote: {
		id: 'channelDetails.footerNote',
		defaultMessage: 'このアカウントの全端末に適用される。オフにしてもメッセージと履歴はアプリ内に残る。'
	}
})

export function ChannelNotificationIcon({
	mode,
	size = 16,
	className
}: {
	mode: ChannelNotificationMode
	size?: number
	className?: string
}) {
	switch (mode) {
		case 'silent':
			return <VolumeX size={size} className={className} aria-hidden="true" />
		case 'off':
			return <BellOff size={size} className={className} aria-hidden="true" />
		default:
			return <Bell size={size} className={className} aria-hidden="true" />
	}
}

interface ChannelDetailsModalProps {
	open: boolean
	view: 'details' | 'notifications'
	canGoBackToDetails: boolean
	channel: Channel | undefined
	title: string
	subtitle?: string
	mode: ChannelNotificationMode
	savingMode: ChannelNotificationMode | null
	onClose: () => void
	onOpenNotifications: () => void
	onBackToDetails: () => void
	onSelectMode: (mode: ChannelNotificationMode) => void
}

const MODE_OPTIONS: Array<{
	value: ChannelNotificationMode
	labelKey: 'normalLabel' | 'silentLabel' | 'offLabel'
	descKey: 'normalDescription' | 'silentDescription' | 'offDescription'
}> = [
	{ value: 'normal', labelKey: 'normalLabel', descKey: 'normalDescription' },
	{ value: 'silent', labelKey: 'silentLabel', descKey: 'silentDescription' },
	{ value: 'off', labelKey: 'offLabel', descKey: 'offDescription' }
]

/** チャンネル詳細およびチャンネル単位のプッシュ通知設定モーダル（スマホでは下シート）。 */
export default function ChannelDetailsModal({
	open,
	view,
	canGoBackToDetails,
	channel,
	title,
	subtitle,
	mode,
	savingMode,
	onClose,
	onOpenNotifications,
	onBackToDetails,
	onSelectMode
}: ChannelDetailsModalProps) {
	const intl = useIntl()
	const currentModeLabel = intl.formatMessage(
		channelNotificationMessages[
			mode === 'silent' ? 'silentLabel' : mode === 'off' ? 'offLabel' : 'normalLabel'
		]
	)

	const topic = channel?.topic?.trim() || ''
	const purpose = channel?.purpose?.trim() || ''
	const aboutText = purpose && purpose !== topic ? purpose : ''

	return (
		<Modal
			open={open}
			onClose={onClose}
			title={view === 'details' ? title : intl.formatMessage(messages.notificationsTitle)}
		>
			{view === 'details' ? (
				<div className="channel-modal-content">
					{(topic || aboutText || subtitle) && (
						<ListSection title={intl.formatMessage(messages.aboutSection)}>
							{(topic || subtitle) && (
								<ListItem
									title={intl.formatMessage(messages.topicLabel)}
									subtitle={topic || subtitle}
									className="channel-detail-item"
								/>
							)}
							{aboutText && (
								<ListItem
									title={intl.formatMessage(messages.purposeLabel)}
									subtitle={aboutText}
									className="channel-detail-item"
								/>
							)}
						</ListSection>
					)}
					<ListSection title={intl.formatMessage(messages.settingsSection)}>
						<ListItem
							start={<ChannelNotificationIcon mode={mode} size={16} />}
							title={intl.formatMessage(messages.notificationsRow)}
							end={<span className="settings-value">{currentModeLabel}</span>}
							chevron
							onClick={onOpenNotifications}
						/>
					</ListSection>
				</div>
			) : (
				<div className="channel-modal-content">
					{canGoBackToDetails && (
						<div className="channel-modal-back">
							<Button
								variant="ghost"
								size="sm"
								icon={<ChevronLeft size={16} aria-hidden="true" />}
								onClick={onBackToDetails}
							>
								{intl.formatMessage(messages.backToDetails)}
							</Button>
						</div>
					)}
					<div className="channel-notif-summary">
						<span className="channel-notif-target">{intl.formatMessage(messages.targetChannel, { title })}</span>
						<span className="channel-notif-current">
							{intl.formatMessage(messages.currentMode, { mode: currentModeLabel })}
						</span>
					</div>
					<ListRadioGroup
						title={intl.formatMessage(messages.radioGroupLabel, { title })}
						footer={intl.formatMessage(messages.footerNote)}
					>
						{MODE_OPTIONS.map((opt) => {
							const isSelected = opt.value === mode
							const isSaving = savingMode === opt.value
							return (
								<ListRadioItem
									key={opt.value}
									className="channel-notif-radio"
									value={opt.value}
									start={<ChannelNotificationIcon mode={opt.value} size={16} />}
									title={intl.formatMessage(channelNotificationMessages[opt.labelKey])}
									subtitle={intl.formatMessage(channelNotificationMessages[opt.descKey])}
									checked={isSelected}
									disabled={savingMode !== null && !isSaving}
									end={isSaving ? <Spinner size={16} /> : isSelected ? <Check size={16} className="settings-check" aria-hidden="true" /> : undefined}
									onChange={() => onSelectMode(opt.value)}
								/>
							)
						})}
					</ListRadioGroup>
				</div>
			)}
		</Modal>
	)
}
