import { Button, ListItem, ListRadioGroup, ListRadioItem, ListSection, Modal, Spinner } from '@nuage/ui'
import { Bell, BellOff, Check, ChevronLeft, VolumeX } from 'lucide-react'
import { NOTIFICATION_MODE_LABEL_IDS, notificationModeLabelId } from '../i18n/channelNotifications'
import type { MessageId } from '../i18n/t'
import { useT } from '../i18n/useT'
import type { Channel, ChannelNotificationMode } from '../types/chat'

const NOTIFICATION_MODE_DESCRIPTION_IDS = {
	normal: 'channelDetails.notifications.normal.description',
	silent: 'channelDetails.notifications.silent.description',
	off: 'channelDetails.notifications.off.description'
} as const satisfies Record<ChannelNotificationMode, MessageId>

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

const MODE_OPTIONS: ChannelNotificationMode[] = ['normal', 'silent', 'off']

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
	const t = useT()
	const currentModeLabel = t(notificationModeLabelId(mode))

	const topic = channel?.topic?.trim() || ''
	const purpose = channel?.purpose?.trim() || ''
	const aboutText = purpose && purpose !== topic ? purpose : ''

	return (
		<Modal
			open={open}
			onClose={onClose}
			title={view === 'details' ? title : t('channelDetails.notifications.title')}
		>
			{view === 'details' ? (
				<div className="channel-modal-content">
					{(topic || aboutText || subtitle) && (
						<ListSection title={t('channelDetails.about.title')}>
							{(topic || subtitle) && (
								<ListItem
									title={t('channelDetails.about.topicLabel')}
									subtitle={topic || subtitle}
									className="channel-detail-item"
								/>
							)}
							{aboutText && (
								<ListItem
									title={t('channelDetails.about.purposeLabel')}
									subtitle={aboutText}
									className="channel-detail-item"
								/>
							)}
						</ListSection>
					)}
					<ListSection title={t('channelDetails.settings.title')}>
						<ListItem
							start={<ChannelNotificationIcon mode={mode} size={16} />}
							title={t('channelDetails.settings.notificationsLabel')}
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
								{t('channelDetails.notifications.backLabel')}
							</Button>
						</div>
					)}
					<div className="channel-notif-summary">
						<span className="channel-notif-target">{t('channelDetails.notifications.targetText', { title })}</span>
						<span className="channel-notif-current">
							{t('channelDetails.notifications.currentModeText', { mode: currentModeLabel })}
						</span>
					</div>
					<ListRadioGroup
						title={t('channelDetails.notifications.modeTitle', { title })}
						footer={t('channelDetails.notifications.note')}
					>
						{MODE_OPTIONS.map((optionMode) => {
							const isSelected = optionMode === mode
							const isSaving = savingMode === optionMode
							return (
								<ListRadioItem
									key={optionMode}
									className="channel-notif-radio"
									value={optionMode}
									start={<ChannelNotificationIcon mode={optionMode} size={16} />}
									title={t(NOTIFICATION_MODE_LABEL_IDS[optionMode])}
									subtitle={t(NOTIFICATION_MODE_DESCRIPTION_IDS[optionMode])}
									checked={isSelected}
									disabled={savingMode !== null && !isSaving}
									end={isSaving ? <Spinner size={16} /> : isSelected ? <Check size={16} className="settings-check" aria-hidden="true" /> : undefined}
									onChange={() => onSelectMode(optionMode)}
								/>
							)
						})}
					</ListRadioGroup>
				</div>
			)}
		</Modal>
	)
}
