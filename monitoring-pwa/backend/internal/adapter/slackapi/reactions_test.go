package slackapi_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/labstack/echo/v4"

	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/domain"
	"github.com/k-wa-wa/nuage-monitoring-stack/monitoring-pwa/backend/internal/usecase"
)

func postHumanMessage(t *testing.T, e *echo.Echo, cookie *http.Cookie, channelID, text, threadTS string) string {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"text": text, "thread_ts": threadTS})
	req := httptest.NewRequest(http.MethodPost, "/api/channels/"+channelID+"/messages", strings.NewReader(string(body)))
	req.Header.Set("Content-Type", "application/json")
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	var res struct {
		Message struct {
			TS string `json:"ts"`
		} `json:"message"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil || res.Message.TS == "" {
		t.Fatalf("human post failed: %d %s", rec.Code, rec.Body.String())
	}
	return res.Message.TS
}

func reactionsOf(t *testing.T, msg interface{}) interface{} {
	t.Helper()
	obj, ok := msg.(map[string]interface{})
	if !ok {
		t.Fatalf("unexpected message shape: %#v", msg)
	}
	return obj["reactions"]
}

func wantReactions(rs ...map[string]interface{}) interface{} {
	out := make([]interface{}, 0, len(rs))
	for _, r := range rs {
		out = append(out, r)
	}
	return out
}

func reaction(name string, users ...string) map[string]interface{} {
	us := make([]interface{}, 0, len(users))
	for _, u := range users {
		us = append(us, u)
	}
	return map[string]interface{}{"name": name, "users": us, "count": float64(len(users))}
}

func TestSlackReactions(t *testing.T) {
	authUC, hub, sender, e := setupSlackTestEnv(t)
	token, _ := authUC.IssueSessionToken("U01ALICE", time.Now())
	cookie := &http.Cookie{Name: usecase.SessionCookieName, Value: token}

	root := postHumanMessage(t, e, cookie, domain.ChannelGeneral, "質問", "")
	reply := postHumanMessage(t, e, cookie, domain.ChannelGeneral, "スレッドの質問", root)
	sse, cancel := hub.SubscribeBrowser("U01ALICE")
	defer cancel()
	pushes := len(sender.channelPushes)

	call := func(method, tokenName string, body interface{}) map[string]interface{} {
		t.Helper()
		return callSlackMethod(t, e, method, tokenName, body)
	}
	expectOK := func(res map[string]interface{}) {
		t.Helper()
		if !reflect.DeepEqual(res, map[string]interface{}{"ok": true}) {
			t.Fatalf("expected {ok: true}, got %+v", res)
		}
	}
	expectErr := func(res map[string]interface{}, code string) {
		t.Helper()
		if res["ok"] != false || res["error"] != code {
			t.Fatalf("expected %s, got %+v", code, res)
		}
	}
	expectSSE := func(ts string, want []domain.Reaction) {
		t.Helper()
		select {
		case ev := <-sse:
			if ev.Type != domain.BrowserEventMessageUpdated || ev.ChannelID != domain.ChannelGeneral || ev.Message.TS != ts {
				t.Fatalf("unexpected SSE event: %+v", ev)
			}
			if !reflect.DeepEqual(ev.Message.Reactions, want) {
				t.Fatalf("unexpected reactions in SSE: %+v", ev.Message.Reactions)
			}
		case <-time.After(time.Second):
			t.Fatal("SSE event was not published")
		}
	}

	// form-urlencoded でも JSON でも受け付け、付けた順に users と種類が並ぶ。
	form := url.Values{"channel": {domain.ChannelGeneral}, "timestamp": {root}, "name": {"eyes"}}
	expectOK(call("reactions.add", testNuageJWTToken, form))
	expectSSE(root, []domain.Reaction{{Name: "eyes", Users: []string{"U01BOT"}, Count: 1}})
	expectErr(call("reactions.add", testNuageJWTToken, form), "already_reacted")
	expectOK(call("reactions.add", testEchoJWTToken, map[string]string{"channel": domain.ChannelGeneral, "timestamp": root, "name": "+1"}))
	expectSSE(root, []domain.Reaction{
		{Name: "eyes", Users: []string{"U01BOT"}, Count: 1},
		{Name: "+1", Users: []string{"U02ECHOBOT"}, Count: 1},
	})
	expectOK(call("reactions.add", testEchoJWTToken, map[string]string{"channel": domain.ChannelGeneral, "timestamp": root, "name": "eyes"}))
	expectSSE(root, []domain.Reaction{
		{Name: "eyes", Users: []string{"U01BOT", "U02ECHOBOT"}, Count: 2},
		{Name: "+1", Users: []string{"U02ECHOBOT"}, Count: 1},
	})
	expectOK(call("reactions.add", testNuageJWTToken, map[string]string{"channel": domain.ChannelGeneral, "timestamp": reply, "name": "white_check_mark"}))
	expectSSE(reply, []domain.Reaction{{Name: "white_check_mark", Users: []string{"U01BOT"}, Count: 1}})

	// conversations.history / replies と画面向け API が Slack と同じ形の reactions を返す。
	rootReactions := wantReactions(reaction("eyes", "U01BOT", "U02ECHOBOT"), reaction("+1", "U02ECHOBOT"))
	hist := call("conversations.history", testNuageJWTToken, map[string]string{"channel": domain.ChannelGeneral})
	if got := reactionsOf(t, hist["messages"].([]interface{})[0]); !reflect.DeepEqual(got, rootReactions) {
		t.Fatalf("unexpected history reactions: %#v", got)
	}
	replies := call("conversations.replies", testNuageJWTToken, map[string]string{"channel": domain.ChannelGeneral, "ts": root})["messages"].([]interface{})
	if got := reactionsOf(t, replies[0]); !reflect.DeepEqual(got, rootReactions) {
		t.Fatalf("unexpected replies parent reactions: %#v", got)
	}
	if got := reactionsOf(t, replies[1]); !reflect.DeepEqual(got, wantReactions(reaction("white_check_mark", "U01BOT"))) {
		t.Fatalf("unexpected reply reactions: %#v", got)
	}
	req := httptest.NewRequest(http.MethodGet, "/api/channels/"+domain.ChannelGeneral+"/messages", nil)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	var list struct {
		Messages []map[string]interface{} `json:"messages"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &list); err != nil || len(list.Messages) != 1 {
		t.Fatalf("unexpected messages response: %s", rec.Body.String())
	}
	if got := list.Messages[0]["reactions"]; !reflect.DeepEqual(got, rootReactions) {
		t.Fatalf("unexpected UI reactions: %#v", got)
	}

	// 外すと SSE で知らせ、最後の 1 つを外すと reactions を省く。
	expectOK(call("reactions.remove", testEchoJWTToken, map[string]string{"channel": domain.ChannelGeneral, "timestamp": root, "name": "eyes"}))
	expectSSE(root, []domain.Reaction{
		{Name: "eyes", Users: []string{"U01BOT"}, Count: 1},
		{Name: "+1", Users: []string{"U02ECHOBOT"}, Count: 1},
	})
	expectErr(call("reactions.remove", testEchoJWTToken, map[string]string{"channel": domain.ChannelGeneral, "timestamp": root, "name": "eyes"}), "no_reaction")
	expectOK(call("reactions.remove", testNuageJWTToken, map[string]string{"channel": domain.ChannelGeneral, "timestamp": root, "name": "eyes"}))
	expectSSE(root, []domain.Reaction{{Name: "+1", Users: []string{"U02ECHOBOT"}, Count: 1}})
	expectOK(call("reactions.remove", testEchoJWTToken, map[string]string{"channel": domain.ChannelGeneral, "timestamp": root, "name": "+1"}))
	expectSSE(root, nil)
	hist = call("conversations.history", testNuageJWTToken, map[string]string{"channel": domain.ChannelGeneral})
	if _, ok := hist["messages"].([]interface{})[0].(map[string]interface{})["reactions"]; ok {
		t.Fatalf("reactions must be omitted when empty: %+v", hist)
	}

	// エラーは Slack と同じ名前で返し、何も配信しない。
	for _, tc := range []struct {
		method, token string
		body          map[string]string
		code          string
	}{
		{"reactions.add", testNuageJWTToken, map[string]string{"channel": domain.ChannelGeneral, "name": "eyes"}, "no_item_specified"},
		{"reactions.add", testNuageJWTToken, map[string]string{"timestamp": root, "name": "eyes"}, "no_item_specified"},
		{"reactions.add", testNuageJWTToken, map[string]string{"channel": domain.ChannelGeneral, "timestamp": root}, "invalid_name"},
		{"reactions.add", testNuageJWTToken, map[string]string{"channel": domain.ChannelGeneral, "timestamp": root, "name": ":eyes:"}, "invalid_name"},
		{"reactions.add", testNuageJWTToken, map[string]string{"channel": domain.ChannelGeneral, "timestamp": root, "name": "Eyes"}, "invalid_name"},
		{"reactions.add", testNuageJWTToken, map[string]string{"channel": domain.ChannelGeneral, "timestamp": "1.000000", "name": "eyes"}, "message_not_found"},
		{"reactions.remove", testNuageJWTToken, map[string]string{"channel": domain.ChannelGeneral, "timestamp": "1.000000", "name": "eyes"}, "message_not_found"},
		{"reactions.add", testNuageJWTToken, map[string]string{"channel": "CNOPE", "timestamp": root, "name": "eyes"}, "channel_not_found"},
		{"reactions.remove", testNuageJWTToken, map[string]string{"channel": "CNOPE", "timestamp": root, "name": "eyes"}, "channel_not_found"},
		{"reactions.add", "jwt-wrong", map[string]string{"channel": domain.ChannelGeneral, "timestamp": root, "name": "eyes"}, "invalid_auth"},
	} {
		expectErr(call(tc.method, tc.token, tc.body), tc.code)
	}

	// 他 bot の DM には付けられない (AuthorizeBotChannel と同じ認可)。
	dm := domain.DMChannelID("U01ALICE", "U02ECHOBOT")
	dmTS := postHumanMessage(t, e, cookie, dm, "echo への DM", "")
	expectErr(call("reactions.add", testNuageJWTToken, map[string]string{"channel": dm, "timestamp": dmTS, "name": "eyes"}), "channel_not_found")
	<-sse // DM の message_created
	expectOK(call("reactions.add", testEchoJWTToken, map[string]string{"channel": dm, "timestamp": dmTS, "name": "eyes"}))
	select {
	case ev := <-sse:
		if ev.Type != domain.BrowserEventMessageUpdated || ev.ChannelID != dm {
			t.Fatalf("unexpected SSE event for DM: %+v", ev)
		}
	case <-time.After(time.Second):
		t.Fatal("SSE event was not published for DM")
	}
	select {
	case ev := <-sse:
		t.Fatalf("unexpected extra SSE event: %+v", ev)
	default:
	}

	// リアクションでは Web Push を送らない。
	if len(sender.channelPushes) != pushes || len(sender.broadcasts) != 0 || len(sender.userPayloads) != 0 {
		t.Fatalf("reactions must not send Web Push: channel=%+v broadcasts=%+v user=%+v", sender.channelPushes, sender.broadcasts, sender.userPayloads)
	}
}
