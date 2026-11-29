package usecase

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
)

var (
	slackLinkLabelRe = regexp.MustCompile(`<(https?://[^|>]+)\|([^>]+)>`)
	slackLinkBareRe  = regexp.MustCompile(`<(https?://[^>]+)>`)
	mdLinkRe         = regexp.MustCompile(`\[([^\]]+)\]\((https?://[^)]+)\)`)
	mdDoubleBoldRe   = regexp.MustCompile(`\*\*([^\n*]+?)\*\*`)
	mdDoubleUnderRe  = regexp.MustCompile(`__([^\n_]+?)__`)
	mdBoldRe         = regexp.MustCompile(`\*([^\n*]+?)\*`)
	mdStrikeRe       = regexp.MustCompile(`~([^\n~]+?)~`)
	mdCodeRe         = regexp.MustCompile("`([^\n`]+?)`")
	mdItalicRe       = regexp.MustCompile(`(^|[\s(])_([^\s_](?:[^\n_]*[^\s_])?)_($|[\s).,!?:;])`)
)

// plainPushText は Web Push 通知バナー向けに Markdown / Slack mrkdwn の装飾記号を除去したテキストを返す。
func plainPushText(s string) string {
	out := strings.TrimSpace(s)
	if out == "" {
		return ""
	}
	out = slackLinkLabelRe.ReplaceAllString(out, "$2")
	out = slackLinkBareRe.ReplaceAllString(out, "$1")
	out = mdLinkRe.ReplaceAllString(out, "$1")
	out = mdCodeRe.ReplaceAllString(out, "$1")
	out = mdDoubleBoldRe.ReplaceAllString(out, "$1")
	out = mdDoubleUnderRe.ReplaceAllString(out, "$1")
	out = mdBoldRe.ReplaceAllString(out, "$1")
	out = mdStrikeRe.ReplaceAllString(out, "$1")
	out = mdItalicRe.ReplaceAllString(out, "$1$2$3")
	return strings.TrimSpace(out)
}

// NotificationListResult は通知一覧の応答データである。
type NotificationListResult struct {
	Items   []domain.NotificationItem
	HasMore bool
}

// NotificationUsecase は Webhook からの通知投稿と通知履歴一覧を扱う。
type NotificationUsecase struct {
	channels ChannelRepository
	messages MessageRepository
	events   EventPublisher
	push     PushSender
}

// NewNotificationUsecase は新しい NotificationUsecase を生成する。
func NewNotificationUsecase(
	channels ChannelRepository,
	messages MessageRepository,
	events EventPublisher,
	push PushSender,
) *NotificationUsecase {
	return &NotificationUsecase{
		channels: channels,
		messages: messages,
		events:   events,
		push:     push,
	}
}

// List はページネーションに従って通知一覧を返す。
func (u *NotificationUsecase) List(beforeTS string, limit int) (NotificationListResult, error) {
	items, hasMore, err := u.messages.ListNotifications(beforeTS, limit)
	if err != nil {
		return NotificationListResult{}, err
	}
	return NotificationListResult{
		Items:   items,
		HasMore: hasMore,
	}, nil
}

// PostNotification は通知を指定チャンネルへ投稿し、画面・bot・Web Push へ知らせる。
func (u *NotificationUsecase) PostNotification(ctx context.Context, n domain.Notification) (*domain.Message, error) {
	target := strings.TrimSpace(n.Channel)
	if target == "" {
		return nil, ErrInvalidInput
	}
	ch, err := u.channels.GetChannelByIDOrName(target)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return nil, ErrChannelNotFound
		}
		return nil, fmt.Errorf("%w: %w", ErrChannelFetch, err)
	}
	if ch.IsIM || !ch.IsChannel {
		return nil, ErrForbidden
	}

	username := strings.TrimSpace(n.Username)
	if username == "" {
		switch ch.ID {
		case domain.ChannelArgoCD:
			username = "Argo CD"
		case domain.ChannelKeel:
			username = "Keel"
		default:
			username = "Nuage Notify"
		}
	}

	level := strings.TrimSpace(n.Level)
	if level == "" {
		level = "info"
	}

	var text, pushTitle, pushBody string
	if strings.TrimSpace(n.Text) != "" || n.Blocks != "" {
		text = strings.TrimSpace(n.Text)
		pushTitle = strings.TrimSpace(n.PushTitle)
		if pushTitle == "" {
			pushTitle = fmt.Sprintf("%s (#%s)", username, ch.Name)
		}
		pushBody = strings.TrimSpace(n.PushBody)
		if pushBody == "" {
			pushBody = plainPushText(text)
		}
	} else {
		// 非推奨の旧形式 (title / body)。将来廃止予定のため過渡期のみ対応する。
		title := strings.TrimSpace(n.Title)
		body := strings.TrimSpace(n.Body)
		if title == "" || body == "" {
			return nil, ErrInvalidInput
		}
		text = fmt.Sprintf("**%s**\n%s", title, body)
		if body == title {
			text = fmt.Sprintf("**%s**", title)
		}
		pushTitle = title
		pushBody = plainPushText(body)
	}

	msg, err := u.messages.CreateMessage(domain.CreateMessageParams{
		ChannelID:  ch.ID,
		UserID:     domain.SystemBotUserID,
		BotID:      domain.SystemBotID,
		Username:   username,
		Text:       text,
		Blocks:     n.Blocks,
		Level:      level,
		SourceKind: "notification",
		Details:    n.Details,
		URL:        n.URL,
	})
	if err != nil {
		return nil, err
	}

	publishMessageCreated(ctx, u.events, u.push, *ch, *msg, &domain.PushNotification{
		Title:      pushTitle,
		Body:       pushBody,
		URL:        domain.ThreadURL(ch.ID, msg.TS),
		TargetURL:  n.URL,
		DirectOpen: n.DirectOpen,
		Level:      level,
		Tag:        fmt.Sprintf("msg-%s-%s", ch.ID, msg.TS),
	})
	return msg, nil
}
