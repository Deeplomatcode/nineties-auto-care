// This file was auto-generated. Do not edit.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      ai_usage: {
        Row: {
          ai_day: string
          calls: number
          workshop_id: string
        }
        Insert: {
          ai_day: string
          calls?: number
          workshop_id: string
        }
        Update: {
          ai_day?: string
          calls?: number
          workshop_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_usage_workshop_id_fkey"
            columns: ["workshop_id"]
            isOneToOne: false
            referencedRelation: "workshops"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          actor: string
          at: string
          entity: string
          entity_id: string
          id: string
          workshop_id: string | null
        }
        Insert: {
          action: string
          actor: string
          at?: string
          entity: string
          entity_id: string
          id?: string
          workshop_id?: string | null
        }
        Update: {
          action?: string
          actor?: string
          at?: string
          entity?: string
          entity_id?: string
          id?: string
          workshop_id?: string | null
        }
        Relationships: []
      }
      consents: {
        Row: {
          captured_at: string
          captured_by: string
          channel: string
          customer_id: string
          id: string
          purpose: string
          seq: number
          source: string | null
          status: string
          workshop_id: string
        }
        Insert: {
          captured_at?: string
          captured_by?: string
          channel: string
          customer_id: string
          id?: string
          purpose: string
          seq?: never
          source?: string | null
          status: string
          workshop_id: string
        }
        Update: {
          captured_at?: string
          captured_by?: string
          channel?: string
          customer_id?: string
          id?: string
          purpose?: string
          seq?: never
          source?: string | null
          status?: string
          workshop_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "consents_customer_fk"
            columns: ["workshop_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["workshop_id", "id"]
          },
        ]
      }
      customer_replies: {
        Row: {
          ai_category: string | null
          ai_confidence: number | null
          ai_extracted_mileage: number | null
          ai_key_words: string[] | null
          ai_latency_ms: number | null
          ai_model: string | null
          ai_prompt_version: string | null
          ai_reason: string | null
          capture_method: string | null
          captured_by: string | null
          created_at: string
          final_category: string | null
          id: string
          needs_callback: boolean
          reminder_id: string
          reply_text: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          workshop_id: string
        }
        Insert: {
          ai_category?: string | null
          ai_confidence?: number | null
          ai_extracted_mileage?: number | null
          ai_key_words?: string[] | null
          ai_latency_ms?: number | null
          ai_model?: string | null
          ai_prompt_version?: string | null
          ai_reason?: string | null
          capture_method?: string | null
          captured_by?: string | null
          created_at?: string
          final_category?: string | null
          id?: string
          needs_callback?: boolean
          reminder_id: string
          reply_text?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          workshop_id: string
        }
        Update: {
          ai_category?: string | null
          ai_confidence?: number | null
          ai_extracted_mileage?: number | null
          ai_key_words?: string[] | null
          ai_latency_ms?: number | null
          ai_model?: string | null
          ai_prompt_version?: string | null
          ai_reason?: string | null
          capture_method?: string | null
          captured_by?: string | null
          created_at?: string
          final_category?: string | null
          id?: string
          needs_callback?: boolean
          reminder_id?: string
          reply_text?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          workshop_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_replies_reminder_fk"
            columns: ["workshop_id", "reminder_id"]
            isOneToOne: false
            referencedRelation: "reminders"
            referencedColumns: ["workshop_id", "id"]
          },
        ]
      }
      customers: {
        Row: {
          address: string | null
          created_at: string
          customer_type: string | null
          email: string | null
          full_name: string
          id: string
          notes: string | null
          phone_e164: string | null
          preferred_channel: string | null
          whatsapp_e164: string | null
          workshop_id: string
        }
        Insert: {
          address?: string | null
          created_at?: string
          customer_type?: string | null
          email?: string | null
          full_name: string
          id?: string
          notes?: string | null
          phone_e164?: string | null
          preferred_channel?: string | null
          whatsapp_e164?: string | null
          workshop_id: string
        }
        Update: {
          address?: string | null
          created_at?: string
          customer_type?: string | null
          email?: string | null
          full_name?: string
          id?: string
          notes?: string | null
          phone_e164?: string | null
          preferred_channel?: string | null
          whatsapp_e164?: string | null
          workshop_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "customers_workshop_id_fkey"
            columns: ["workshop_id"]
            isOneToOne: false
            referencedRelation: "workshops"
            referencedColumns: ["id"]
          },
        ]
      }
      odometer_readings: {
        Row: {
          confirmed_by: string
          error_pct: number | null
          estimate_at_time: number | null
          id: string
          read_at: string
          reading_km: number
          source: string | null
          vehicle_id: string
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
          workshop_id: string
        }
        Insert: {
          confirmed_by?: string
          error_pct?: number | null
          estimate_at_time?: number | null
          id?: string
          read_at?: string
          reading_km: number
          source?: string | null
          vehicle_id: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
          workshop_id: string
        }
        Update: {
          confirmed_by?: string
          error_pct?: number | null
          estimate_at_time?: number | null
          id?: string
          read_at?: string
          reading_km?: number
          source?: string | null
          vehicle_id?: string
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
          workshop_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "odometer_readings_vehicle_fk"
            columns: ["workshop_id", "vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["workshop_id", "id"]
          },
        ]
      }
      reminders: {
        Row: {
          booked_for: string | null
          channel: string | null
          created_at: string
          due_on: string | null
          id: string
          lead_days: number
          outcome: string
          sent_at: string | null
          service_record_id: string
          status: string | null
          trigger: string | null
          vehicle_id: string
          workshop_id: string
        }
        Insert: {
          booked_for?: string | null
          channel?: string | null
          created_at?: string
          due_on?: string | null
          id?: string
          lead_days: number
          outcome?: string
          sent_at?: string | null
          service_record_id: string
          status?: string | null
          trigger?: string | null
          vehicle_id: string
          workshop_id: string
        }
        Update: {
          booked_for?: string | null
          channel?: string | null
          created_at?: string
          due_on?: string | null
          id?: string
          lead_days?: number
          outcome?: string
          sent_at?: string | null
          service_record_id?: string
          status?: string | null
          trigger?: string | null
          vehicle_id?: string
          workshop_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reminders_service_record_fk"
            columns: ["workshop_id", "service_record_id"]
            isOneToOne: false
            referencedRelation: "service_records"
            referencedColumns: ["workshop_id", "id"]
          },
          {
            foreignKeyName: "reminders_vehicle_fk"
            columns: ["workshop_id", "vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["workshop_id", "id"]
          },
        ]
      }
      service_costs: {
        Row: {
          id: string
          invoice_reference: string | null
          labour_cost: number | null
          service_record_id: string
          total_cost: number | null
          workshop_id: string
        }
        Insert: {
          id?: string
          invoice_reference?: string | null
          labour_cost?: number | null
          service_record_id: string
          total_cost?: number | null
          workshop_id: string
        }
        Update: {
          id?: string
          invoice_reference?: string | null
          labour_cost?: number | null
          service_record_id?: string
          total_cost?: number | null
          workshop_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "service_costs_service_record_fk"
            columns: ["workshop_id", "service_record_id"]
            isOneToOne: false
            referencedRelation: "service_records"
            referencedColumns: ["workshop_id", "id"]
          },
        ]
      }
      service_record_corrections: {
        Row: {
          corrected_at: string
          corrected_by: string
          id: string
          kind: string
          reason: string
          record_id: string
          workshop_id: string
        }
        Insert: {
          corrected_at?: string
          corrected_by: string
          id?: string
          kind: string
          reason: string
          record_id: string
          workshop_id: string
        }
        Update: {
          corrected_at?: string
          corrected_by?: string
          id?: string
          kind?: string
          reason?: string
          record_id?: string
          workshop_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "service_record_corrections_record_fk"
            columns: ["workshop_id", "record_id"]
            isOneToOne: false
            referencedRelation: "service_records"
            referencedColumns: ["workshop_id", "id"]
          },
        ]
      }
      service_records: {
        Row: {
          corrects_record_id: string | null
          id: string
          last_service_date: string | null
          last_service_mileage: number | null
          mileage_interval: number | null
          next_due_date: string | null
          next_due_mileage: number | null
          notes: string | null
          parts_used: Json | null
          photos: Json
          recorded_at: string
          replaced_at: string | null
          service_interval_days: number | null
          service_type: string | null
          status: string | null
          technician: string | null
          vehicle_id: string
          warranty_period_days: number | null
          workshop_id: string
        }
        Insert: {
          corrects_record_id?: string | null
          id?: string
          last_service_date?: string | null
          last_service_mileage?: number | null
          mileage_interval?: number | null
          next_due_date?: string | null
          next_due_mileage?: number | null
          notes?: string | null
          parts_used?: Json | null
          photos?: Json
          recorded_at?: string
          replaced_at?: string | null
          service_interval_days?: number | null
          service_type?: string | null
          status?: string | null
          technician?: string | null
          vehicle_id: string
          warranty_period_days?: number | null
          workshop_id: string
        }
        Update: {
          corrects_record_id?: string | null
          id?: string
          last_service_date?: string | null
          last_service_mileage?: number | null
          mileage_interval?: number | null
          next_due_date?: string | null
          next_due_mileage?: number | null
          notes?: string | null
          parts_used?: Json | null
          photos?: Json
          recorded_at?: string
          replaced_at?: string | null
          service_interval_days?: number | null
          service_type?: string | null
          status?: string | null
          technician?: string | null
          vehicle_id?: string
          warranty_period_days?: number | null
          workshop_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "service_records_corrects_fk"
            columns: ["workshop_id", "corrects_record_id"]
            isOneToOne: false
            referencedRelation: "service_records"
            referencedColumns: ["workshop_id", "id"]
          },
          {
            foreignKeyName: "service_records_vehicle_fk"
            columns: ["workshop_id", "vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["workshop_id", "id"]
          },
        ]
      }
      vehicle_passports: {
        Row: {
          active: boolean
          issued_at: string
          public_token: string
          vehicle_id: string
          workshop_id: string
        }
        Insert: {
          active?: boolean
          issued_at?: string
          public_token?: string
          vehicle_id: string
          workshop_id: string
        }
        Update: {
          active?: boolean
          issued_at?: string
          public_token?: string
          vehicle_id?: string
          workshop_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vehicle_passports_vehicle_fk"
            columns: ["workshop_id", "vehicle_id"]
            isOneToOne: false
            referencedRelation: "vehicles"
            referencedColumns: ["workshop_id", "id"]
          },
        ]
      }
      vehicles: {
        Row: {
          body_type: string | null
          current_mileage: number | null
          customer_id: string
          fuel_type: string | null
          id: string
          km_per_day: number | null
          km_per_day_source: string
          make: string | null
          mileage_updated_at: string | null
          model: string | null
          notes: string | null
          plate_normalised: string | null
          vehicle_use: string | null
          vin: string | null
          workshop_id: string
          year: number | null
        }
        Insert: {
          body_type?: string | null
          current_mileage?: number | null
          customer_id: string
          fuel_type?: string | null
          id?: string
          km_per_day?: number | null
          km_per_day_source?: string
          make?: string | null
          mileage_updated_at?: string | null
          model?: string | null
          notes?: string | null
          plate_normalised?: string | null
          vehicle_use?: string | null
          vin?: string | null
          workshop_id: string
          year?: number | null
        }
        Update: {
          body_type?: string | null
          current_mileage?: number | null
          customer_id?: string
          fuel_type?: string | null
          id?: string
          km_per_day?: number | null
          km_per_day_source?: string
          make?: string | null
          mileage_updated_at?: string | null
          model?: string | null
          notes?: string | null
          plate_normalised?: string | null
          vehicle_use?: string | null
          vin?: string | null
          workshop_id?: string
          year?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "vehicles_customer_fk"
            columns: ["workshop_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["workshop_id", "id"]
          },
          {
            foreignKeyName: "vehicles_workshop_id_fkey"
            columns: ["workshop_id"]
            isOneToOne: false
            referencedRelation: "workshops"
            referencedColumns: ["id"]
          },
        ]
      }
      workshop_members: {
        Row: {
          created_at: string
          role: string
          user_id: string
          workshop_id: string
        }
        Insert: {
          created_at?: string
          role: string
          user_id: string
          workshop_id: string
        }
        Update: {
          created_at?: string
          role?: string
          user_id?: string
          workshop_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workshop_members_workshop_id_fkey"
            columns: ["workshop_id"]
            isOneToOne: false
            referencedRelation: "workshops"
            referencedColumns: ["id"]
          },
        ]
      }
      workshops: {
        Row: {
          city: string | null
          country_code: string
          created_at: string
          default_km_per_day: number
          id: string
          name: string
          whatsapp_number: string | null
        }
        Insert: {
          city?: string | null
          country_code?: string
          created_at?: string
          default_km_per_day?: number
          id?: string
          name: string
          whatsapp_number?: string | null
        }
        Update: {
          city?: string | null
          country_code?: string
          created_at?: string
          default_km_per_day?: number
          id?: string
          name?: string
          whatsapp_number?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      current_consents: {
        Row: {
          captured_at: string | null
          captured_by: string | null
          channel: string | null
          customer_id: string | null
          id: string | null
          purpose: string | null
          seq: number | null
          source: string | null
          status: string | null
          workshop_id: string | null
        }
        Relationships: [
          {
            foreignKeyName: "consents_customer_fk"
            columns: ["workshop_id", "customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["workshop_id", "id"]
          },
        ]
      }
    }
    Functions: {
      claim_ai_call: {
        Args: { p_cap: number; p_workshop_id: string }
        Returns: boolean
      }
      confirm_reply: {
        Args: {
          p_final_category: string
          p_mileage_km?: number
          p_reply_id: string
        }
        Returns: Json
      }
      correct_service_record: {
        Args: {
          p_last_service_date?: string
          p_last_service_mileage?: number
          p_mileage_interval?: number
          p_reason: string
          p_record_id: string
          p_service_interval_days?: number
          p_service_type?: string
          p_withdraw?: boolean
        }
        Returns: string
      }
      create_workshop: {
        Args: { city?: string; name: string }
        Returns: string
      }
      get_vehicle_passport: {
        Args: { p_token: string }
        Returns: {
          body_type: string
          corrected_on: string
          fuel_type: string
          last_updated: string
          make: string
          masked_plate: string
          model: string
          next_due_date: string
          next_due_mileage: number
          record_reference: string
          service_date: string
          service_interval_days: number
          service_mileage: number
          service_type: string
          workshop_name: string
          workshop_whatsapp: string
          year: number
        }[]
      }
      record_ai_result: {
        Args: {
          p_category: string
          p_confidence: number
          p_key_words: string[]
          p_latency_ms: number
          p_mileage: number
          p_model: string
          p_prompt_version: string
          p_reply_id: string
        }
        Returns: boolean
      }
      record_service: {
        Args: {
          p_invoice_reference?: string
          p_labour_cost?: number
          p_last_service_date?: string
          p_last_service_mileage?: number
          p_mileage_interval?: number
          p_notes?: string
          p_service_interval_days?: number
          p_service_type: string
          p_technician?: string
          p_total_cost?: number
          p_vehicle_id: string
          p_workshop_id: string
        }
        Returns: string
      }
      reissue_vehicle_passport: {
        Args: { p_vehicle_id: string }
        Returns: string
      }
      reset_demo_workshop: { Args: never; Returns: undefined }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalAmplify">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
