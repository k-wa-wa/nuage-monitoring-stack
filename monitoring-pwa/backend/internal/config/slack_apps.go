package config

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"strings"

	"gopkg.in/yaml.v3"
)

var (
	slackAppIDRe = regexp.MustCompile(`^A[A-Z0-9]+$`)
	botUserIDRe  = regexp.MustCompile(`^U[A-Z0-9]+$`)
	botIDRe      = regexp.MustCompile(`^B[A-Z0-9]+$`)
	botNameRe    = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]*$`)
	envRefRe     = regexp.MustCompile(`\$\(([A-Za-z_][A-Za-z0-9_]*)\)`)

	reservedBotNames = map[string]bool{
		"nuage-notify": true,
	}

	allowedEnvRefs = map[string]bool{
		"POD_NAMESPACE": true,
	}
)

// SlackAppConfig は SLACK_APPS_CONFIG_PATH で読み込む Slack App 単位の定義である。
type SlackAppConfig struct {
	ID      string               `yaml:"id"`
	Name    string               `yaml:"name"`
	Auth    SlackAppAuthConfig   `yaml:"auth"`
	BotUser SlackAppBotUserEntry `yaml:"bot_user"`
}

// SlackAppAuthConfig はアプリの SPIFFE 認証設定である。
type SlackAppAuthConfig struct {
	SPIFFEID string `yaml:"spiffe_id"`
}

// SlackAppBotUserEntry はアプリに紐づく bot ユーザー識別情報である。
type SlackAppBotUserEntry struct {
	UserID      string `yaml:"user_id"`
	BotID       string `yaml:"bot_id"`
	DisplayName string `yaml:"display_name"`
}

type slackAppsFile struct {
	Apps []SlackAppConfig `yaml:"apps"`
}

func loadSlackAppsFile(path string) ([]SlackAppConfig, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("SLACK_APPS_CONFIG_PATH (%q) の読み込みに失敗した: %w", path, err)
	}

	var doc slackAppsFile
	dec := yaml.NewDecoder(bytes.NewReader(raw))
	dec.KnownFields(true)
	if err := dec.Decode(&doc); err != nil {
		if errors.Is(err, io.EOF) {
			return nil, nil
		}
		return nil, fmt.Errorf("SLACK_APPS_CONFIG_PATH (%q) の YAML パースに失敗した: %w", path, err)
	}
	var extra interface{}
	if err := dec.Decode(&extra); err != io.EOF {
		return nil, fmt.Errorf("SLACK_APPS_CONFIG_PATH (%q) に複数の YAML ドキュメントが含まれている", path)
	}

	for i := range doc.Apps {
		expanded, err := expandEnvRefs(doc.Apps[i].Auth.SPIFFEID)
		if err != nil {
			return nil, fmt.Errorf("apps[%d].auth.spiffe_id: %w", i, err)
		}
		doc.Apps[i].Auth.SPIFFEID = expanded
	}

	return doc.Apps, nil
}

// expandEnvRefs は YAML 内の $(POD_NAMESPACE) 参照を環境変数で展開する。
// preview 環境で ConfigMap に書かれた $(POD_NAMESPACE) を Pod の Downward API 値へ解決するために使う。
// 秘密情報を含む他環境変数の誤展開・ログ漏えいを防ぐため、許可リストにある変数名のみ展開する。
func expandEnvRefs(raw string) (string, error) {
	var disallowed []string
	var missing []string
	expanded := envRefRe.ReplaceAllStringFunc(raw, func(match string) string {
		sub := envRefRe.FindStringSubmatch(match)
		name := sub[1]
		if !allowedEnvRefs[name] {
			disallowed = append(disallowed, name)
			return ""
		}
		val := strings.TrimSpace(os.Getenv(name))
		if val == "" {
			missing = append(missing, name)
			return ""
		}
		return val
	})
	if len(disallowed) > 0 {
		return "", fmt.Errorf("許可されていない環境変数 %q を参照している", strings.Join(disallowed, ", "))
	}
	if len(missing) > 0 {
		return "", fmt.Errorf("未設定または空の環境変数 %q を参照している", strings.Join(missing, ", "))
	}
	return expanded, nil
}

func validateSlackApps(apps []SlackAppConfig, humanUserIDs map[string]bool) []string {
	if len(apps) == 0 {
		return nil
	}

	var errs []string
	seenAppIDs := make(map[string]bool, len(apps))
	seenSubs := make(map[string]bool, len(apps))
	seenUserIDs := make(map[string]bool, len(apps))
	seenBotIDs := make(map[string]bool, len(apps))
	seenNames := make(map[string]bool, len(apps))

	for i, a := range apps {
		if a.ID != strings.TrimSpace(a.ID) || !slackAppIDRe.MatchString(a.ID) {
			errs = append(errs, fmt.Sprintf("apps[%d].id (%q) は 'A' + 大文字英数字である必要がある", i, a.ID))
		} else if seenAppIDs[a.ID] {
			errs = append(errs, fmt.Sprintf("apps[%d].id (%q) が重複している", i, a.ID))
		}
		seenAppIDs[a.ID] = true

		lowerName := strings.ToLower(a.Name)
		if a.Name != strings.TrimSpace(a.Name) || !botNameRe.MatchString(a.Name) {
			errs = append(errs, fmt.Sprintf("apps[%d].name (%q) は英数字始まりかつ英数字・'-'・'_' のみで構成する必要がある", i, a.Name))
		} else if reservedBotNames[lowerName] {
			errs = append(errs, fmt.Sprintf("apps[%d].name (%q) は予約名のため使用できない", i, a.Name))
		} else if seenNames[lowerName] {
			errs = append(errs, fmt.Sprintf("apps[%d].name (%q) が大文字小文字を区別せず重複している", i, a.Name))
		}
		seenNames[lowerName] = true

		sub := a.Auth.SPIFFEID
		if sub != strings.TrimSpace(sub) || !strings.HasPrefix(sub, "spiffe://") || len(sub) <= len("spiffe://") {
			errs = append(errs, fmt.Sprintf("apps[%d].auth.spiffe_id (%q) は前後に空白のない 'spiffe://' で始まる有効な SPIFFE ID である必要がある", i, sub))
		} else if seenSubs[sub] {
			errs = append(errs, fmt.Sprintf("apps[%d].auth.spiffe_id (%q) が重複している", i, sub))
		}
		seenSubs[sub] = true

		uid := a.BotUser.UserID
		if uid != strings.TrimSpace(uid) || !botUserIDRe.MatchString(uid) {
			errs = append(errs, fmt.Sprintf("apps[%d].bot_user.user_id (%q) は 'U' + 大文字英数字である必要がある", i, uid))
		} else if uid == reservedSystemBotUserID || humanUserIDs[uid] {
			errs = append(errs, fmt.Sprintf("apps[%d].bot_user.user_id (%q) はシステムまたは人間ユーザー ID と衝突している", i, uid))
		} else if seenUserIDs[uid] {
			errs = append(errs, fmt.Sprintf("apps[%d].bot_user.user_id (%q) が重複している", i, uid))
		}
		seenUserIDs[uid] = true

		bid := a.BotUser.BotID
		if bid != strings.TrimSpace(bid) || !botIDRe.MatchString(bid) {
			errs = append(errs, fmt.Sprintf("apps[%d].bot_user.bot_id (%q) は 'B' + 大文字英数字である必要がある", i, bid))
		} else if bid == reservedSystemBotID {
			errs = append(errs, fmt.Sprintf("apps[%d].bot_user.bot_id (%q) はシステム予約 bot ID と衝突している", i, bid))
		} else if seenBotIDs[bid] {
			errs = append(errs, fmt.Sprintf("apps[%d].bot_user.bot_id (%q) が重複している", i, bid))
		}
		seenBotIDs[bid] = true

		if strings.TrimSpace(a.BotUser.DisplayName) == "" {
			errs = append(errs, fmt.Sprintf("apps[%d].bot_user.display_name が空である", i))
		}
	}

	return errs
}
