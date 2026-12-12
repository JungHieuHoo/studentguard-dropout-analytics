// src/pages/AIAssistantPage.tsx
import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Col,
  Divider,
  Empty,
  Input,
  List,
  Row,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  BankOutlined,
  ClearOutlined,
  CopyOutlined,
  FileTextOutlined,
  MailOutlined,
  MessageOutlined,
  ReloadOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  SendOutlined,
  ThunderboltOutlined,
  UserOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import {
  AIActionType,
  AIChatResponse,
  AIChatTurn,
  AIStatusResponse,
  AISuggestedStudent,
} from '../types';

const { Title, Text } = Typography;
const { TextArea } = Input;

interface DisplayMessage extends AIChatTurn {
  id: string;
  timestamp: string;
  mode?: 'student_case' | 'institutional';
  student_code?: string | null;
}

// Lightweight safe Markdown renderer (supports headings, bold, inline code, bullet/numbered lists)
const renderInlineFormatting = (text: string): React.ReactNode[] => {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          style={{
            background: '#e2e8f0',
            padding: '1px 5px',
            borderRadius: 4,
            fontSize: '0.9em',
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
};

const renderMarkdownText = (raw: string): React.ReactNode => {
  const lines = raw.split('\n');
  return (
    <div style={{ lineHeight: 1.65, fontSize: 14 }}>
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={i} style={{ height: 8 }} />;
        }
        if (trimmed.startsWith('### ')) {
          return (
            <div key={i} style={{ fontWeight: 700, fontSize: 15, marginTop: 10, marginBottom: 4, color: '#0f172a' }}>
              {renderInlineFormatting(trimmed.slice(4))}
            </div>
          );
        }
        if (trimmed.startsWith('## ')) {
          return (
            <div key={i} style={{ fontWeight: 700, fontSize: 16, marginTop: 12, marginBottom: 6, color: '#0f172a' }}>
              {renderInlineFormatting(trimmed.slice(3))}
            </div>
          );
        }
        if (/^[-*]\s+/.test(trimmed)) {
          return (
            <div key={i} style={{ paddingLeft: 14, position: 'relative', marginBottom: 4 }}>
              <span style={{ position: 'absolute', left: 2 }}>•</span>
              {renderInlineFormatting(trimmed.replace(/^[-*]\s+/, ''))}
            </div>
          );
        }
        if (/^\d+\.\s+/.test(trimmed)) {
          return (
            <div key={i} style={{ paddingLeft: 6, marginBottom: 4 }}>
              {renderInlineFormatting(trimmed)}
            </div>
          );
        }
        return (
          <div key={i} style={{ marginBottom: 4 }}>
            {renderInlineFormatting(line)}
          </div>
        );
      })}
    </div>
  );
};

export const AIAssistantPage: React.FC = () => {
  const [searchParams] = useSearchParams();

  // AI backend status
  const [aiStatus, setAiStatus] = useState<AIStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);

  // Student context selector (left column)
  const [students, setStudents] = useState<AISuggestedStudent[]>([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<AISuggestedStudent | null>(null);

  // Chat state (right column)
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [sending, setSending] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const fetchStatus = async () => {
    setStatusLoading(true);
    try {
      const res = await api.get<AIStatusResponse>('/api/ai/status');
      setAiStatus(res.data);
    } catch {
      setAiStatus(null);
    } finally {
      setStatusLoading(false);
    }
  };

  const fetchStudents = async (q?: string) => {
    setStudentsLoading(true);
    try {
      const res = await api.get<AISuggestedStudent[]>('/api/ai/suggested-students', {
        params: q ? { q, limit: 20 } : { limit: 15 },
      });
      setStudents(res.data);

      // Auto-select student if passed via query string (?student=SV0001)
      const queryStudent = searchParams.get('student');
      if (queryStudent && !q) {
        const match = res.data.find(
          (item) => item.student_code.toLowerCase() === queryStudent.toLowerCase()
        );
        if (match) {
          setSelectedStudent(match);
        }
      }
    } catch {
      message.error('Failed to load prioritized student list');
    } finally {
      setStudentsLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
    fetchStudents();
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const handleSearchStudents = () => {
    fetchStudents(searchText.trim());
  };

  const handleSelectStudent = (student: AISuggestedStudent | null) => {
    setSelectedStudent(student);
    setMessages([]);
  };

  const handleCopyText = (text: string) => {
    navigator.clipboard.writeText(text);
    message.success('Copied response to clipboard');
  };

  const sendMessage = async (
    customMessage?: string,
    actionType: AIActionType = 'chat',
    displayLabel?: string
  ) => {
    const textToSend = (customMessage ?? inputValue).trim();
    if (!textToSend || sending) return;

    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userMsg: DisplayMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: displayLabel || textToSend,
      timestamp: now,
      mode: selectedStudent ? 'student_case' : 'institutional',
      student_code: selectedStudent?.student_code || null,
    };

    const historyPayload: AIChatTurn[] = messages.slice(-10).map((m) => ({
      role: m.role,
      text: m.text,
    }));

    setMessages((prev) => [...prev, userMsg]);
    if (!customMessage) {
      setInputValue('');
    }
    setSending(true);

    try {
      const res = await api.post<AIChatResponse>('/api/ai/chat', {
        message: textToSend,
        student_code: selectedStudent?.student_code || null,
        action_type: actionType,
        history: historyPayload,
      });

      const aiMsg: DisplayMessage = {
        id: `model-${Date.now()}`,
        role: 'model',
        text: res.data.reply,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        mode: res.data.mode,
        student_code: res.data.student_code,
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err: any) {
      const detail =
        err.response?.data?.detail || 'Unable to reach Gemini AI Assistant. Please try again.';
      message.error(detail);
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'model',
          text: `**Error:** ${detail}`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const renderRiskBadge = (s: AISuggestedStudent) => {
    if (s.latest_risk_level === 'High') {
      return <Tag color="red">High Risk ({s.latest_risk_score}%)</Tag>;
    }
    if (s.latest_risk_level === 'Medium') {
      return <Tag color="orange">Medium ({s.latest_risk_score}%)</Tag>;
    }
    if (s.latest_risk_level === 'Low') {
      return <Tag color="green">Low ({s.latest_risk_score}%)</Tag>;
    }
    if (!s.tuition_up_to_date) {
      return <Tag color="volcano">Tuition Overdue</Tag>;
    }
    return <Tag color="default">{s.target || 'Enrolled'}</Tag>;
  };

  return (
    <div>
      {/* Page Header */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          marginBottom: 20,
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div>
          <Title level={3} style={{ margin: 0, color: '#0f172a' }}>
            AI Advisor Assistant
          </Title>
          <Text type="secondary">
            Gemini-powered copilot grounded in live SIS records, EDA findings, and ML dropout models.
          </Text>
        </div>

        <Space>
          {statusLoading ? (
            <Spin size="small" />
          ) : aiStatus?.configured ? (
            <Tag icon={<SafetyCertificateOutlined />} color="success" style={{ padding: '4px 10px' }}>
              Gemini Connected · {aiStatus.model}
            </Tag>
          ) : (
            <Tag icon={<WarningOutlined />} color="error" style={{ padding: '4px 10px' }}>
              API Key Not Configured
            </Tag>
          )}
          <Tooltip title="Refresh connection status">
            <Button icon={<ReloadOutlined />} onClick={fetchStatus} />
          </Tooltip>
        </Space>
      </div>

      {!statusLoading && aiStatus && !aiStatus.configured && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 16 }}
          message="Gemini API Key is not configured"
          description="Please add your GEMINI_API_KEY inside studentGuard_backend/.env and restart the FastAPI server."
        />
      )}

      <Row gutter={[20, 20]}>
        {/* LEFT COLUMN: Context Mode & Prioritized Student Selector */}
        <Col xs={24} lg={8} xl={7}>
          <Card
            title={
              <Space>
                <BankOutlined style={{ color: '#2563eb' }} />
                <span>Advising Context</span>
              </Space>
            }
            styles={{ body: { padding: 16 } }}
            style={{ borderRadius: 12 }}
          >
            {/* Institutional Mode Card */}
            <div
              onClick={() => handleSelectStudent(null)}
              style={{
                padding: '12px 14px',
                borderRadius: 10,
                cursor: 'pointer',
                border: !selectedStudent ? '1.5px solid #2563eb' : '1px solid #e2e8f0',
                background: !selectedStudent ? '#eff6ff' : '#ffffff',
                marginBottom: 14,
                transition: 'all 0.2s',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text strong style={{ color: !selectedStudent ? '#1d4ed8' : '#0f172a' }}>
                  Institutional Overview Mode
                </Text>
                {!selectedStudent && <Badge status="processing" />}
              </div>
              <Text type="secondary" style={{ fontSize: 12 }}>
                Ask about campus-wide dropout trends, EDA insights, and ML model comparisons.
              </Text>
            </div>

            <Divider style={{ margin: '12px 0' }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                Or Select a Student Case
              </Text>
            </Divider>

            <Input.Search
              placeholder="Search Student ID (e.g., SV0001)..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              onSearch={handleSearchStudents}
              enterButton={<SearchOutlined />}
              allowClear
              onClear={() => fetchStudents('')}
              style={{ marginBottom: 12 }}
            />

            <div style={{ maxHeight: 430, overflowY: 'auto', paddingRight: 4 }}>
              <List
                loading={studentsLoading}
                dataSource={students}
                locale={{ emptyText: <Empty description="No matching students" /> }}
                renderItem={(item) => {
                  const isSelected = selectedStudent?.student_code === item.student_code;
                  return (
                    <div
                      onClick={() => handleSelectStudent(item)}
                      style={{
                        padding: '10px 12px',
                        marginBottom: 8,
                        borderRadius: 10,
                        cursor: 'pointer',
                        border: isSelected ? '1.5px solid #2563eb' : '1px solid #e2e8f0',
                        background: isSelected ? '#eff6ff' : '#ffffff',
                        transition: 'all 0.15s',
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          marginBottom: 4,
                        }}
                      >
                        <Text strong>{item.student_code}</Text>
                        {renderRiskBadge(item)}
                      </div>
                      <div style={{ fontSize: 12, color: '#64748b' }}>
                        Sem 1 GPA: <strong>{item.sem1_gpa}</strong> · Approved:{' '}
                        <strong>
                          {item.sem1_approved}/{item.sem1_enrolled}
                        </strong>
                      </div>
                      <Space size={4} style={{ marginTop: 6 }} wrap>
                        {!item.tuition_up_to_date && (
                          <Tag color="red" style={{ fontSize: 11, margin: 0 }}>
                            Overdue Tuition
                          </Tag>
                        )}
                        {item.debtor && (
                          <Tag color="orange" style={{ fontSize: 11, margin: 0 }}>
                            Debtor
                          </Tag>
                        )}
                        {item.scholarship_holder && (
                          <Tag color="green" style={{ fontSize: 11, margin: 0 }}>
                            Scholarship
                          </Tag>
                        )}
                      </Space>
                    </div>
                  );
                }}
              />
            </div>
          </Card>
        </Col>

        {/* RIGHT COLUMN: Quick Actions & Free-Form Gemini Chat */}
        <Col xs={24} lg={16} xl={17}>
          <Card
            style={{
              borderRadius: 12,
              display: 'flex',
              flexDirection: 'column',
              height: 'calc(100vh - 200px)',
              minHeight: 600,
            }}
            styles={{
              body: {
                display: 'flex',
                flexDirection: 'column',
                height: '100%',
                padding: 16,
              },
            }}
          >
            {/* Active Context Banner */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '10px 14px',
                borderRadius: 10,
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                marginBottom: 12,
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              <Space>
                <Avatar
                  size="small"
                  style={{ backgroundColor: '#2563eb' }}
                  icon={<RobotOutlined />}
                />
                {selectedStudent ? (
                  <div>
                    <Text strong>Student Case Mode: {selectedStudent.student_code}</Text>
                    <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
                      (PII anonymized before sending to Gemini)
                    </Text>
                  </div>
                ) : (
                  <div>
                    <Text strong>Institutional & ML Insights Mode</Text>
                    <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
                      Grounded in live database stats & EDA/ML reports
                    </Text>
                  </div>
                )}
              </Space>

              <Button
                size="small"
                icon={<ClearOutlined />}
                onClick={() => setMessages([])}
                disabled={messages.length === 0}
              >
                Clear Chat
              </Button>
            </div>

            {/* Quick Action Buttons */}
            <div style={{ marginBottom: 12 }}>
              <Space wrap size={8}>
                {selectedStudent ? (
                  <>
                    <Button
                      size="small"
                      type="primary"
                      ghost
                      icon={<ThunderboltOutlined />}
                      disabled={sending}
                      onClick={() =>
                        sendMessage(
                          'Provide concrete next steps for this semester.',
                          'intervention_plan',
                          `Generate Intervention Plan for ${selectedStudent.student_code}`
                        )
                      }
                    >
                      Intervention Plan
                    </Button>
                    <Button
                      size="small"
                      icon={<MailOutlined />}
                      disabled={sending}
                      onClick={() =>
                        sendMessage(
                          'Keep it concise, warm, and invite them to a 15-minute check-in.',
                          'outreach_email',
                          `Draft Outreach Email for ${selectedStudent.student_code}`
                        )
                      }
                    >
                      Draft Outreach Email
                    </Button>
                    <Button
                      size="small"
                      icon={<MessageOutlined />}
                      disabled={sending}
                      onClick={() =>
                        sendMessage(
                          'Focus on empathy and identifying root academic or financial barriers.',
                          'counseling_script',
                          `15-Min Counseling Script for ${selectedStudent.student_code}`
                        )
                      }
                    >
                      Counseling Script
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      size="small"
                      type="primary"
                      ghost
                      icon={<FileTextOutlined />}
                      disabled={sending}
                      onClick={() =>
                        sendMessage(
                          'Highlight top risk drivers and actionable institutional priorities.',
                          'institutional_report',
                          'Generate Executive Dropout Risk Summary'
                        )
                      }
                    >
                      Executive Risk Summary
                    </Button>
                    <Button
                      size="small"
                      disabled={sending}
                      onClick={() =>
                        sendMessage(
                          'Compare the trained ML models in this project and explain which metrics matter most for dropout prediction.'
                        )
                      }
                    >
                      Compare ML Models
                    </Button>
                    <Button
                      size="small"
                      disabled={sending}
                      onClick={() =>
                        sendMessage(
                          'Which student segments should advisors prioritize first this week based on our financial and GPA data?'
                        )
                      }
                    >
                      Priority Risk Segments
                    </Button>
                  </>
                )}
              </Space>
            </div>

            {/* Chat Messages Feed */}
            <div
              style={{
                flex: 1,
                overflowY: 'auto',
                padding: '12px 8px',
                background: '#f8fafc',
                borderRadius: 10,
                border: '1px solid #e2e8f0',
                marginBottom: 12,
              }}
            >
              {messages.length === 0 ? (
                <div
                  style={{
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    textAlign: 'center',
                    padding: 24,
                    color: '#64748b',
                  }}
                >
                  <Avatar
                    size={54}
                    icon={<RobotOutlined />}
                    style={{
                      background: 'linear-gradient(135deg, #2563eb 0%, #3b82f6 100%)',
                      marginBottom: 14,
                    }}
                  />
                  <Title level={5} style={{ margin: '0 0 6px 0', color: '#0f172a' }}>
                    {selectedStudent
                      ? `Ready to assist with ${selectedStudent.student_code}`
                      : 'How can I help your advising workflow today?'}
                  </Title>
                  <Text type="secondary" style={{ maxWidth: 480 }}>
                    {selectedStudent
                      ? 'Use the quick actions above to generate an intervention plan, outreach email, or counseling script — or ask any specific question below.'
                      : 'Ask any question in English or Vietnamese about institutional dropout trends, EDA findings, ML models, or select a specific student on the left.'}
                  </Text>
                </div>
              ) : (
                messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={msg.id}
                      style={{
                        display: 'flex',
                        justifyContent: isUser ? 'flex-end' : 'flex-start',
                        marginBottom: 14,
                        gap: 10,
                      }}
                    >
                      {!isUser && (
                        <Avatar
                          size={32}
                          icon={<RobotOutlined />}
                          style={{ backgroundColor: '#2563eb', flexShrink: 0, marginTop: 2 }}
                        />
                      )}
                      <div
                        style={{
                          maxWidth: '82%',
                          padding: '10px 14px',
                          borderRadius: isUser ? '14px 14px 4px 14px' : '14px 14px 14px 4px',
                          background: isUser ? '#2563eb' : '#ffffff',
                          color: isUser ? '#ffffff' : '#0f172a',
                          border: isUser ? 'none' : '1px solid #e2e8f0',
                          boxShadow: '0 1px 2px rgba(15, 23, 42, 0.05)',
                        }}
                      >
                        {isUser ? (
                          <div style={{ whiteSpace: 'pre-wrap', fontSize: 14 }}>{msg.text}</div>
                        ) : (
                          renderMarkdownText(msg.text)
                        )}
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            marginTop: 6,
                            gap: 12,
                          }}
                        >
                          <span
                            style={{
                              fontSize: 11,
                              opacity: isUser ? 0.8 : 0.55,
                            }}
                          >
                            {msg.timestamp}
                          </span>
                          {!isUser && (
                            <Tooltip title="Copy response">
                              <Button
                                type="text"
                                size="small"
                                icon={<CopyOutlined style={{ fontSize: 12 }} />}
                                onClick={() => handleCopyText(msg.text)}
                                style={{ height: 22, padding: '0 4px', color: '#64748b' }}
                              />
                            </Tooltip>
                          )}
                        </div>
                      </div>
                      {isUser && (
                        <Avatar
                          size={32}
                          icon={<UserOutlined />}
                          style={{ backgroundColor: '#0891b2', flexShrink: 0, marginTop: 2 }}
                        />
                      )}
                    </div>
                  );
                })
              )}

              {sending && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 4px' }}>
                  <Avatar size={32} icon={<RobotOutlined />} style={{ backgroundColor: '#2563eb' }} />
                  <div
                    style={{
                      padding: '10px 14px',
                      borderRadius: 12,
                      background: '#ffffff',
                      border: '1px solid #e2e8f0',
                    }}
                  >
                    <Spin size="small" />{' '}
                    <Text type="secondary" style={{ marginLeft: 8, fontSize: 13 }}>
                      Analyzing SIS context with Gemini...
                    </Text>
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Free-Form Input Bar */}
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end' }}>
              <TextArea
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  selectedStudent
                    ? `Ask anything about ${selectedStudent.student_code} (English or Vietnamese)...`
                    : 'Ask anything about student risk trends, advising strategies, or ML models...'
                }
                autoSize={{ minRows: 1, maxRows: 4 }}
                disabled={sending}
                style={{ borderRadius: 10 }}
              />
              <Button
                type="primary"
                icon={<SendOutlined />}
                loading={sending}
                disabled={!inputValue.trim()}
                onClick={() => sendMessage()}
                style={{ height: 38, paddingInline: 18, borderRadius: 10 }}
              >
                Send
              </Button>
            </div>
          </Card>
        </Col>
      </Row>
    </div>
  );
};