package usecase

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
)

// BotStatus は画面に返す bot の識別情報とオンライン状態である。
type BotStatus struct {
	ID          string
	UserID      string
	Name        string
	DisplayName string
	Online      bool
}

// BootstrapResult は初期画面向けのユーザー・チャンネル・bot 状態一覧の組である。
type BootstrapResult struct {
	User     domain.User
	Channels []domain.Channel
	Bots     []BotStatus
}

// PostHumanMessageResult は人間ユーザーの投稿結果である。
type PostHumanMessageResult struct {
	Message        domain.Message
	BotOnline      bool
	DeliveredToBot bool
}

// ChatUsecase はチャンネル・メッセージ・スレッド・既読・検索・通知設定・SSE 購読を扱う。
type ChatUsecase struct {
	channels      ChannelRepository
	messages      MessageRepository
	notifSettings ChannelNotificationRepository
	events        EventPublisher
	browser       BrowserEventSubscriber
	push          PushSender
	bots          []domain.BotIdentity
	botByUser     map[string]domain.BotIdentity
}

// NewChatUsecase は新しい ChatUsecase を生成する。
func NewChatUsecase(
	channels ChannelRepository,
	messages MessageRepository,
	notifSettings ChannelNotificationRepository,
	events EventPublisher,
	browser BrowserEventSubscriber,
	push PushSender,
	bots ...domain.BotIdentity,
) *ChatUsecase {
	copied := make([]domain.BotIdentity, len(bots))
	byUser := make(map[string]domain.BotIdentity, len(bots))
	for i, b := range bots {
		copied[i] = b
		if b.UserID != "" {
			byUser[b.UserID] = b
		}
	}
	return &ChatUsecase{
		channels:      channels,
		messages:      messages,
		notifSettings: notifSettings,
		events:        events,
		browser:       browser,
		push:          push,
		bots:          copied,
		botByUser:     byUser,
	}
}

func (c *ChatUsecase) filterVisibleChannels(chs []domain.Channel) []domain.Channel {
	out := make([]domain.Channel, 0, len(chs))
	for _, ch := range chs {
		if ch.IsIM {
			if _, ok := c.botByUser[ch.DMBotUserID]; !ok {
				continue
			}
		}
		out = append(out, ch)
	}
	return out
}

// Bootstrap はログイン後の初期表示データを返す。
func (c *ChatUsecase) Bootstrap(user domain.User) (BootstrapResult, error) {
	chs, err := c.channels.ListChannelsForUser(user.ID)
	if err != nil {
		return BootstrapResult{}, err
	}
	bots := make([]BotStatus, 0, len(c.bots))
	for _, b := range c.bots {
		online := false
		if c.events != nil {
			online = c.events.IsBotOnline(b.UserID)
		}
		bots = append(bots, BotStatus{
			ID:          b.BotID,
			UserID:      b.UserID,
			Name:        b.Name,
			DisplayName: b.EffectiveDisplayName(),
			Online:      online,
		})
	}
	return BootstrapResult{
		User:     user,
		Channels: c.filterVisibleChannels(chs),
		Bots:     bots,
	}, nil
}

// ListChannelsForUser はユーザーがアクセス可能なチャンネル一覧を返す。
func (c *ChatUsecase) ListChannelsForUser(userID string) ([]domain.Channel, error) {
	chs, err := c.channels.ListChannelsForUser(userID)
	if err != nil {
		return nil, err
	}
	return c.filterVisibleChannels(chs), nil
}

// ListAllChannelsForBot は指定 bot が参照可能な Slack API 向けチャンネル一覧を返す。
// DM チャンネルは呼び出し元 bot 自身のもの (dm_bot_user_id == botUserID) のみ返す。
func (c *ChatUsecase) ListAllChannelsForBot(botUserID string, includePublic, includeIM bool) ([]domain.Channel, error) {
	chs, err := c.channels.ListAllChannels(includePublic, includeIM)
	if err != nil {
		return nil, err
	}
	out := make([]domain.Channel, 0, len(chs))
	for _, ch := range chs {
		if ch.IsIM && ch.DMBotUserID != botUserID {
			continue
		}
		out = append(out, ch)
	}
	return out, nil
}

// GetChannel は ID でチャンネルを取得する (アクセス制御なし、内部・人間認可補助用)。
func (c *ChatUsecase) GetChannel(channelID string) (*domain.Channel, error) {
	ch, err := c.channels.GetChannelByID(channelID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return nil, ErrChannelNotFound
		}
		return nil, fmt.Errorf("%w: %w", ErrChannelFetch, err)
	}
	return ch, nil
}

// AuthorizeBotChannel は指定 bot がチャンネルへアクセスできるか検証する。
// DM チャンネルは相手 bot (dm_bot_user_id == bot.UserID) にのみ許可し、他 bot の DM は ErrForbidden を返す。
func (c *ChatUsecase) AuthorizeBotChannel(bot domain.BotIdentity, channelID string) (*domain.Channel, error) {
	ch, err := c.GetChannel(channelID)
	if err != nil {
		return nil, err
	}
	if ch.IsIM && ch.DMBotUserID != bot.UserID {
		return nil, ErrForbidden
	}
	return ch, nil
}

// AuthorizeChannel は指定人間ユーザーがチャンネルへアクセスできるか検証する。
func (c *ChatUsecase) AuthorizeChannel(userID, channelID string) (*domain.Channel, error) {
	ch, err := c.GetChannel(channelID)
	if err != nil {
		return nil, err
	}
	if ch.IsIM && ch.DMUserID != userID {
		return nil, ErrForbidden
	}
	return ch, nil
}

// ListMessages は人間向け UI 向けにチャンネルのメッセージ一覧（昇順）を返す。
func (c *ChatUsecase) ListMessages(userID, channelID, beforeTS string, limit int) (*domain.Channel, []domain.Message, bool, error) {
	ch, err := c.AuthorizeChannel(userID, channelID)
	if err != nil {
		return nil, nil, false, err
	}
	ch.NotificationMode, err = c.notifSettings.GetChannelNotificationMode(userID, ch.ID)
	if err != nil {
		return nil, nil, false, err
	}
	msgs, hasMore, err := c.messages.ListChannelMessagesAsc(ch.ID, beforeTS, limit)
	if err != nil {
		return nil, nil, false, err
	}
	return ch, msgs, hasMore, nil
}

// ListMessagesDescForBot は Slack API (`conversations.history`) 向けに指定 bot が参照可能なメッセージ一覧（降順）を返す。
func (c *ChatUsecase) ListMessagesDescForBot(bot domain.BotIdentity, channelID, oldest, latest string, inclusive bool, limit int) ([]domain.Message, bool, error) {
	if _, err := c.AuthorizeBotChannel(bot, channelID); err != nil {
		return nil, false, err
	}
	return c.messages.ListChannelMessagesDesc(channelID, oldest, latest, inclusive, limit)
}

// GetThreadForUser は人間向け UI 向けにスレッドの親メッセージと返信一覧を返す。
func (c *ChatUsecase) GetThreadForUser(userID, channelID, parentTS string) (*domain.Channel, *domain.Message, []domain.Message, error) {
	ch, err := c.AuthorizeChannel(userID, channelID)
	if err != nil {
		return nil, nil, nil, err
	}
	parent, replies, err := c.messages.GetThreadMessages(ch.ID, parentTS)
	if err != nil {
		return nil, nil, nil, err
	}
	return ch, parent, replies, nil
}

// GetThreadForBot は Slack API (`conversations.replies`) 向けに指定 bot が参照可能なスレッドの親メッセージと返信一覧を返す。
func (c *ChatUsecase) GetThreadForBot(bot domain.BotIdentity, channelID, parentTS string) (*domain.Message, []domain.Message, error) {
	if _, err := c.AuthorizeBotChannel(bot, channelID); err != nil {
		return nil, nil, err
	}
	return c.messages.GetThreadMessages(channelID, parentTS)
}

// PostHumanMessage は人間ユーザーからのメッセージを保存し、既読を更新し、SSE・Socket Mode へ配信する。
func (c *ChatUsecase) PostHumanMessage(ctx context.Context, user domain.User, channelID, rawText, threadTS string) (PostHumanMessageResult, error) {
	ch, err := c.AuthorizeChannel(user.ID, channelID)
	if err != nil {
		return PostHumanMessageResult{}, err
	}
	text := strings.TrimSpace(rawText)
	if text == "" {
		return PostHumanMessageResult{}, ErrInvalidInput
	}

	normalizedText := domain.NormalizeBotMentions(text, c.bots)
	threadTS = strings.TrimSpace(threadTS)
	if threadTS != "" {
		if _, err := c.messages.GetMessageByTS(ch.ID, threadTS); err != nil {
			if errors.Is(err, ErrNotFound) {
				return PostHumanMessageResult{}, ErrThreadNotFound
			}
			return PostHumanMessageResult{}, fmt.Errorf("%w: %w", ErrThreadVerify, err)
		}
	}

	msg, err := c.messages.CreateMessage(domain.CreateMessageParams{
		ChannelID: ch.ID,
		ThreadTS:  threadTS,
		UserID:    user.ID,
		Username:  user.DisplayName,
		Text:      normalizedText,
	})
	if err != nil {
		return PostHumanMessageResult{}, err
	}

	_ = c.channels.MarkChannelRead(user.ID, ch.ID, msg.TS)
	delivered := publishMessageCreated(ctx, c.events, nil, *ch, *msg, nil)
	online := false
	if c.events != nil {
		if ch.IsIM {
			online = c.events.IsBotOnline(ch.DMBotUserID)
		} else {
			online = c.events.IsAnyBotOnline()
		}
	}

	return PostHumanMessageResult{
		Message:        *msg,
		BotOnline:      online,
		DeliveredToBot: delivered,
	}, nil
}

// PostBotMessage は Slack bot からのメッセージを保存し、SSE・Socket Mode・Web Push へ配信する。
func (c *ChatUsecase) PostBotMessage(
	ctx context.Context,
	bot domain.BotIdentity,
	channelID, threadTS, username, text, blocksJSON string,
) (*domain.Message, error) {
	ch, err := c.AuthorizeBotChannel(bot, channelID)
	if err != nil {
		return nil, err
	}
	if threadTS != "" {
		if _, err := c.messages.GetMessageByTS(channelID, threadTS); err != nil {
			if errors.Is(err, ErrNotFound) {
				return nil, ErrThreadNotFound
			}
			return nil, err
		}
	}
	if username == "" {
		username = bot.Name
	}

	msg, err := c.messages.CreateMessage(domain.CreateMessageParams{
		ChannelID: channelID,
		ThreadTS:  threadTS,
		UserID:    bot.UserID,
		BotID:     bot.BotID,
		Username:  username,
		Text:      text,
		Blocks:    blocksJSON,
		Level:     "info",
	})
	if err != nil {
		return nil, err
	}

	pushURL := domain.ChannelURL(channelID)
	if msg.ThreadTS != "" {
		pushURL = domain.ThreadURL(channelID, msg.ThreadTS)
	}
	pushTitle := fmt.Sprintf("%s (#%s)", username, ch.Name)
	if ch.IsIM {
		pushTitle = fmt.Sprintf("%s (DM)", username)
	}
	publishMessageCreated(ctx, c.events, c.push, *ch, *msg, &domain.PushNotification{
		Title: pushTitle,
		Body:  text,
		URL:   pushURL,
		Level: "info",
		Tag:   fmt.Sprintf("msg-%s-%s", channelID, msg.TS),
	})

	return msg, nil
}

// UpdateBotMessage は Slack bot からのメッセージ更新を検証・保存し、SSE へ配信する。
// 対象メッセージの投稿者 (BotID と UserID) が呼び出し元 bot と一致しない場合は ErrCantUpdateMessage を返す。
func (c *ChatUsecase) UpdateBotMessage(
	ctx context.Context,
	bot domain.BotIdentity,
	channelID, ts, text, blocksJSON string,
) (*domain.Message, error) {
	ch, err := c.AuthorizeBotChannel(bot, channelID)
	if err != nil {
		return nil, err
	}
	existing, err := c.messages.GetMessageByTS(channelID, ts)
	if err != nil {
		return nil, err
	}
	if existing.BotID == "" || existing.BotID != bot.BotID || existing.UserID != bot.UserID {
		return nil, ErrCantUpdateMessage
	}

	updated, err := c.messages.UpdateMessage(channelID, ts, text, blocksJSON)
	if err != nil {
		return nil, err
	}
	publishMessageUpdated(ctx, c.events, nil, *ch, *updated, nil)
	return updated, nil
}

// AddBotReaction は bot のリアクションをメッセージに付け、更新後のメッセージを SSE へ配信する。
// 画面の表示を変えるだけなので Web Push は送らない。
func (c *ChatUsecase) AddBotReaction(ctx context.Context, bot domain.BotIdentity, channelID, ts, name string) (*domain.Message, error) {
	return c.changeBotReaction(ctx, bot, channelID, ts, name, c.messages.AddReaction)
}

// RemoveBotReaction は bot が付けたリアクションをメッセージから外し、更新後のメッセージを SSE へ配信する。
func (c *ChatUsecase) RemoveBotReaction(ctx context.Context, bot domain.BotIdentity, channelID, ts, name string) (*domain.Message, error) {
	return c.changeBotReaction(ctx, bot, channelID, ts, name, c.messages.RemoveReaction)
}

func (c *ChatUsecase) changeBotReaction(
	ctx context.Context,
	bot domain.BotIdentity,
	channelID, ts, name string,
	change func(channelID, ts, userID, name string) error,
) (*domain.Message, error) {
	ch, err := c.AuthorizeBotChannel(bot, channelID)
	if err != nil {
		return nil, err
	}
	if !domain.ValidReactionName(name) {
		return nil, ErrInvalidName
	}
	if err := change(channelID, ts, bot.UserID, name); err != nil {
		return nil, err
	}
	msg, err := c.messages.GetMessageByTS(channelID, ts)
	if err != nil {
		return nil, err
	}
	publishMessageUpdated(ctx, c.events, nil, *ch, *msg, nil)
	return msg, nil
}

// MarkRead は指定ユーザーのチャンネル既読位置を更新する。
func (c *ChatUsecase) MarkRead(userID, channelID, ts string) error {
	ch, err := c.AuthorizeChannel(userID, channelID)
	if err != nil {
		return err
	}
	return c.channels.MarkChannelRead(userID, ch.ID, ts)
}

// GetChannelNotificationMode は指定ユーザーのチャンネル通知設定を返す。
func (c *ChatUsecase) GetChannelNotificationMode(userID, channelID string) (domain.ChannelNotificationMode, error) {
	ch, err := c.AuthorizeChannel(userID, channelID)
	if err != nil {
		return "", err
	}
	return c.notifSettings.GetChannelNotificationMode(userID, ch.ID)
}

// SetChannelNotificationMode は指定ユーザーのチャンネル通知設定を更新する。
func (c *ChatUsecase) SetChannelNotificationMode(userID, channelID string, rawMode string) (string, domain.ChannelNotificationMode, error) {
	ch, err := c.AuthorizeChannel(userID, channelID)
	if err != nil {
		return "", "", err
	}
	mode, ok := domain.ParseChannelNotificationMode(rawMode)
	if !ok {
		return "", "", ErrInvalidInput
	}
	if err := c.notifSettings.SetChannelNotificationMode(userID, ch.ID, mode); err != nil {
		return "", "", err
	}
	return ch.ID, mode, nil
}

// Search はユーザーが閲覧可能なチャンネル内をキーワード検索する。
func (c *ChatUsecase) Search(userID, query, channelID string, limit int) ([]domain.SearchResult, error) {
	q := strings.TrimSpace(query)
	if q == "" {
		return []domain.SearchResult{}, nil
	}
	results, err := c.messages.SearchMessages(q, channelID, userID, limit)
	if err != nil {
		return nil, err
	}
	filtered := make([]domain.SearchResult, 0, len(results))
	for _, r := range results {
		if r.IsIM {
			if _, ok := c.botByUser[r.DMBotUserID]; !ok {
				continue
			}
		}
		filtered = append(filtered, r)
	}
	return filtered, nil
}

// SubscribeEvents はブラウザ SSE 向けのイベントストリームを購読し、登録済み全 bot の現在状態を返す。
func (c *ChatUsecase) SubscribeEvents(userID string) (<-chan domain.BrowserEvent, func(), []domain.BotStatusEvent) {
	ch, cancel := c.browser.SubscribeBrowser(userID)
	statuses := make([]domain.BotStatusEvent, 0, len(c.bots))
	for _, b := range c.bots {
		statuses = append(statuses, domain.BotStatusEvent{
			BotID:  b.BotID,
			UserID: b.UserID,
			Name:   b.Name,
			Online: c.browser.IsBotOnline(b.UserID),
		})
	}
	return ch, cancel, statuses
}
